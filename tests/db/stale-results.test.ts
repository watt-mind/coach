import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { discardAdherenceIfReplanned } from '../../server/utils/outdated-adherence'
import { linkWorkoutToMatchingPlannedWorkout } from '../../server/utils/planned-workout-linking'
import { deletePlannedWorkoutsAndQueueRemovals } from '../../server/utils/published-event-removal'
import { calendarNoteRepository } from '../../server/utils/repositories/calendarNoteRepository'
import { plannedWorkoutRepository } from '../../server/utils/repositories/plannedWorkoutRepository'
import { workoutRepository } from '../../server/utils/repositories/workoutRepository'
import { updateJourneyEventAsRead } from '../../server/utils/services/journey-event-edit'
import { resetAnalysesOfLoggedEvent } from '../../server/utils/services/wellnessEventService'

const { dispatchTask } = vi.hoisted(() => ({ dispatchTask: vi.fn() }))
vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask }))
vi.mock('../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))
vi.mock('../../server/utils/workout-insight-email', () => ({ queueWorkoutInsightEmail: vi.fn() }))

const userId = 'stale-results-user'
const clean = () => prisma.user.deleteMany({ where: { id: userId } })
const day = (date: string) => new Date(`2026-03-${date}T00:00:00Z`)

beforeEach(async () => {
  await clean()
  dispatchTask.mockClear()
  await prisma.user.create({
    data: { id: userId, email: `${userId}@example.test`, timezone: 'UTC' }
  })
})
afterAll(async () => {
  await clean()
  await prisma.$disconnect()
})

describe('results of a completed session (CW-1511)', () => {
  const plan = (id: string, date: string) =>
    prisma.plannedWorkout.create({
      data: {
        id,
        userId,
        externalId: id,
        date: day(date),
        title: id,
        type: 'Ride',
        durationSec: 3600
      }
    })
  const activity = {
    type: 'Ride',
    title: 'Ride',
    date: new Date('2026-03-10T10:00:00Z'),
    durationSec: 3600,
    rpe: 4,
    sessionRpe: 240
  }
  const sync = (change: object = {}) => {
    const data = { ...activity, ...change }
    return workoutRepository.upsert(
      userId,
      'strava',
      's1',
      { ...data, userId, source: 'strava', externalId: 's1' },
      data
    )
  }
  const planned = (id: string) => prisma.plannedWorkout.findUniqueOrThrow({ where: { id } })
  const stored = () => prisma.workout.findFirstOrThrow({ where: { userId } })

  beforeEach(async () => {
    await plan('old-day', '10')
    await plan('new-day', '13')
    const { record } = await sync()
    await linkWorkoutToMatchingPlannedWorkout(record)
    await prisma.workout.update({
      where: { id: record.id },
      data: { aiAnalysis: 'Good', aiAnalysisStatus: 'COMPLETED', overallScore: 8 }
    })
    await prisma.planAdherence.create({
      data: { workoutId: record.id, plannedWorkoutId: 'old-day', analysisStatus: 'COMPLETED' }
    })
  })

  it('completes the plan of the new day when the provider corrects the date', async () => {
    const { record } = await sync({ date: new Date('2026-03-13T10:00:00Z') })
    expect(await planned('old-day')).toMatchObject({
      completed: false,
      completionStatus: 'PENDING'
    })
    expect(await prisma.planAdherence.count()).toBe(0)

    await linkWorkoutToMatchingPlannedWorkout(record)
    expect(await planned('new-day')).toMatchObject({ completed: true })
    expect(await stored()).toMatchObject({
      plannedWorkoutId: 'new-day',
      aiAnalysisStatus: 'OUTDATED',
      overallScore: null
    })
  })

  it('keeps the plan when the provider corrects only the time', async () => {
    await sync({ date: new Date('2026-03-10T12:00:00Z') })
    expect(await stored()).toMatchObject({
      plannedWorkoutId: 'old-day',
      aiAnalysisStatus: 'COMPLETED'
    })
  })

  it('marks the analysis when the planned session changes, not its title', async () => {
    const before = await planned('old-day')
    await discardAdherenceIfReplanned(before, 'old-day', { title: 'Other' })
    expect((await stored()).aiAnalysisStatus).toBe('COMPLETED')

    await discardAdherenceIfReplanned(before, 'old-day', { durationSec: 5400 })
    expect((await stored()).aiAnalysisStatus).toBe('OUTDATED')
  })

  it.each([
    ['on its own', () => plannedWorkoutRepository.delete('old-day', userId)],
    [
      'with others',
      () =>
        prisma.$transaction((tx) => deletePlannedWorkoutsAndQueueRemovals(tx, userId, { userId }))
    ]
  ])('marks the analysis when the planned workout is deleted %s', async (_name, remove) => {
    await remove()
    expect(await stored()).toMatchObject({ plannedWorkoutId: null, aiAnalysisStatus: 'OUTDATED' })
  })

  it('discards the comparison when the provider corrects only the sport', async () => {
    await sync({ type: 'Run' })
    expect(await prisma.planAdherence.count({ where: { workout: { userId } } })).toBe(0)
  })

  it('marks the analysis when the provider sends another rating', async () => {
    await sync({ sessionRpe: undefined })
    expect((await stored()).aiAnalysisStatus).toBe('COMPLETED')

    await sync({ rpe: 8, sessionRpe: undefined })
    expect(await stored()).toMatchObject({ aiAnalysisStatus: 'OUTDATED', sessionRpe: 480 })
    expect(dispatchTask).not.toHaveBeenCalledWith('analyze-workout', expect.anything())
  })
})

describe('wellness analyses after a changed event (CW-1511)', () => {
  const note = (change: object = {}) => ({
    userId,
    source: 'intervals',
    externalId: 'n1',
    title: 'Flu',
    category: 'SICK',
    startDate: day('05'),
    endDate: day('08'),
    ...change
  })
  const save = (change?: object) =>
    calendarNoteRepository.upsert(userId, 'intervals', 'n1', note(change))
  const dropped = async () =>
    (
      await prisma.wellness.findMany({
        where: { userId, aiAnalysisStatus: 'NOT_STARTED' },
        orderBy: { date: 'asc' }
      })
    ).map(({ date }) => date.getUTCDate())

  beforeEach(async () => {
    await prisma.wellness.createMany({
      data: ['04', '05', '22', '23'].map((date) => ({
        userId,
        date: day(date),
        aiAnalysisStatus: 'COMPLETED',
        aiAnalysisJson: { executive_summary: date }
      }))
    })
  })

  it('drops those of a note that is shortened or deleted, and none when it is synced again', async () => {
    await save()
    await save({ rawJson: { updated: 'later' } })
    expect(await dropped()).toEqual([])

    await save({ endDate: day('06') })
    expect(await dropped()).toEqual([5, 22])
  })

  it('drops those of a deleted note', async () => {
    await save()
    await calendarNoteRepository.deleteExternal(userId, 'intervals', ['n1'])
    expect(await dropped()).toEqual([5, 22])
  })

  it('leaves them when a note about something else is deleted', async () => {
    await save({ title: 'Buy tyres', category: 'NOTE' })
    await calendarNoteRepository.deleteExternal(userId, 'intervals', ['n1'])
    expect(await dropped()).toEqual([])
  })

  it('drops those of a logged event that is moved or deleted', async () => {
    const event = await prisma.athleteJourneyEvent.create({
      data: {
        userId,
        timestamp: new Date('2026-03-09T08:00:00Z'),
        eventType: 'WELLNESS_CHECK',
        category: 'FATIGUE',
        severity: 6
      }
    })
    await updateJourneyEventAsRead(event, { severity: 6 })
    expect(await dropped()).toEqual([])

    const moved = await updateJourneyEventAsRead(event, {
      timestamp: new Date('2026-03-08T08:00:00Z')
    })
    expect(await dropped()).toEqual([22, 23])

    await prisma.wellness.updateMany({ where: { userId }, data: { aiAnalysisStatus: 'COMPLETED' } })
    await resetAnalysesOfLoggedEvent(moved!)
    expect(await dropped()).toEqual([22])
  })
})
