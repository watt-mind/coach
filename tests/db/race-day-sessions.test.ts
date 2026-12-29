import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { createEventForUser, updateEventForUser } from '../../server/utils/event-service'
import { movePlannedWorkoutForUser } from '../../server/utils/planned-workout-service'
import { IntervalsService } from '../../server/utils/services/intervalsService'
import { formatDateUTC } from '../../server/utils/date'
import { refreshStoredFuelingPlans } from '../../server/utils/nutrition/refresh-stored-fueling'
import { readPlanOfDay } from '../../server/utils/plans/plan-of-day'

vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn(async () => {}) }))
vi.mock('../../server/utils/nutrition/refresh-stored-fueling', async (importOriginal) => {
  const original = await importOriginal<{ refreshStoredFuelingPlans: () => Promise<void> }>()
  return { ...original, refreshStoredFuelingPlans: vi.fn(original.refreshStoredFuelingPlans) }
})
vi.mock('../../server/utils/intervals-sync', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  syncEventToIntervals: vi.fn(async () => ({ synced: false }))
}))

const userId = 'race-day-user'
const DAY = 24 * 60 * 60 * 1000
const today = new Date(`${formatDateUTC(new Date())}T00:00:00.000Z`)
const inDays = (days: number) => new Date(today.getTime() + days * DAY)

const session = (id: string, date: Date, fields: object = {}) =>
  prisma.plannedWorkout.create({
    data: {
      id,
      userId,
      externalId: `ai_gen_${id}`,
      date,
      title: id,
      type: 'Ride',
      managedBy: 'COACH_WATTS',
      ...fields
    } as any
  })
const left = async () =>
  (await prisma.plannedWorkout.findMany({ where: { userId }, select: { id: true } }))
    .map(({ id }) => id)
    .sort()

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await prisma.syncQueue.deleteMany({ where: { userId } })
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.user.create({
    data: {
      id: userId,
      email: 'race-day@example.test',
      timezone: 'UTC',
      integrations: {
        create: { provider: 'intervals', accessToken: 'token', externalUserId: 'i1' }
      }
    }
  })
})
afterAll(async () => {
  await prisma.syncQueue.deleteMany({ where: { userId } })
  await prisma.user.deleteMany({ where: { id: userId } })
})

it('takes only untouched generated sessions off the day of a new race', async () => {
  const raceDay = inDays(10)
  await session('generated', raceDay, { externalId: '777' })
  await session('own', raceDay, { managedBy: 'USER' })
  await session('note', raceDay, { type: 'Note', category: 'NOTE' })
  await session('day-before', inDays(9))
  await session('adjusting', raceDay)
  await prisma.workoutStructureGenerationRun.create({
    data: {
      plannedWorkoutId: 'adjusting',
      userId,
      generationRevision: 1,
      idempotencyKey: 'race-day-adjusting',
      mode: 'adjust',
      status: 'RUNNING',
      startedAt: new Date()
    }
  })

  await createEventForUser(userId, { title: 'Race', date: raceDay } as any)

  expect(await left()).toEqual(['adjusting', 'day-before', 'note', 'own'])
  const removals = await prisma.syncQueue.findMany({ where: { userId, operation: 'DELETE' } })
  expect(removals.map(({ entityId, payload }) => [entityId, payload])).toEqual([
    ['generated', { externalId: '777' }]
  ])
})

it('keeps what was put on a day that already had another race', async () => {
  await createEventForUser(userId, {
    title: 'First',
    date: inDays(9),
    endDate: inDays(10)
  } as any)
  await session('warm-up', inDays(10))
  await session('gained', inDays(11))
  await createEventForUser(userId, {
    title: 'Second',
    date: inDays(10),
    endDate: inDays(11)
  } as any)
  expect(await left()).toEqual(['warm-up'])
})

it('leaves a day alone on which a session is completed or skipped', async () => {
  await session('done', today, { completed: true, completionStatus: 'COMPLETED' })
  await session('open', today)
  await createEventForUser(userId, { title: 'Race', date: today } as any)
  expect(await left()).toEqual(['done', 'open'])
})

it.each([null, 'B'])('keeps the sessions during a long event (priority %s)', async (priority) => {
  await session('camp', inDays(12))
  await createEventForUser(userId, {
    title: 'Camp',
    priority,
    date: inDays(10),
    endDate: inDays(40)
  } as any)
  expect(await left()).toEqual(['camp'])
})

it('clears only the days that a moved race gains', async () => {
  const race = await createEventForUser(userId, {
    title: 'Stage race',
    date: inDays(10),
    endDate: inDays(11)
  } as any)
  // Added to the race day on purpose, after the race was entered
  await session('kept', inDays(11))
  await session('gained', inDays(12))
  await updateEventForUser(userId, race.id, { date: inDays(11), endDate: inDays(12) })
  expect(await left()).toEqual(['kept'])
})

it('clears the day of a race that an import brings or a drag on the calendar moves', async () => {
  await session('first', inDays(10))
  await session('second', inDays(14))
  await IntervalsService.processWebhookEvent(userId, 'CALENDAR_UPDATED', {
    events: [
      {
        id: 123,
        category: 'RACE_A',
        type: 'Ride',
        name: 'Imported race',
        description: '',
        start_date_local: `${formatDateUTC(inDays(10))}T09:00:00`
      }
    ],
    deleted_events: []
  })
  const imported = await prisma.plannedWorkout.findFirstOrThrow({
    where: { userId, externalId: '123' }
  })
  expect(await left()).toEqual([imported.id, 'second'].sort())

  await movePlannedWorkoutForUser(userId, imported.id, formatDateUTC(inDays(14)))
  expect(await left()).toEqual([imported.id])

  // Its second day loses a session too, so the fueling of that day changes
  await prisma.event.updateMany({ where: { userId }, data: { endDate: inDays(15) } })
  await session('second-day', inDays(19))
  vi.mocked(refreshStoredFuelingPlans).mockClear()
  await movePlannedWorkoutForUser(userId, imported.id, formatDateUTC(inDays(18)))
  expect(await left()).toEqual([imported.id])
  expect(
    vi.mocked(refreshStoredFuelingPlans).mock.calls.flatMap(([, days]) => days)
  ).toContainEqual(inDays(19))
})

it('changes nothing when an import brings an unchanged race again', async () => {
  const sync = () =>
    IntervalsService.processWebhookEvent(userId, 'CALENDAR_UPDATED', {
      events: [
        {
          id: 124,
          category: 'RACE_B',
          type: 'Ride',
          name: 'Same race',
          description: '',
          start_date_local: `${formatDateUTC(inDays(10))}T09:00:00`
        }
      ],
      deleted_events: []
    })
  await sync()
  await session('added-later', inDays(10))
  await sync()
  expect(await left()).toContain('added-later')
})

it('goes by the plan that still has its sessions, when two replaced plans cover today', async () => {
  const plan = (name: string, status: string, startDate: Date) =>
    prisma.trainingPlan.create({
      data: {
        userId,
        name,
        status,
        startDate,
        blocks: {
          create: {
            order: 1,
            name: 'Base',
            type: 'BASE',
            primaryFocus: 'AEROBIC_ENDURANCE',
            startDate,
            durationWeeks: 1,
            weeks: {
              create: {
                weekNumber: 1,
                volumeTargetMinutes: 60,
                tssTarget: 50,
                startDate,
                endDate: new Date(startDate.getTime() + 6 * DAY)
              }
            }
          }
        }
      },
      include: { blocks: { include: { weeks: true } } }
    })
  const replacedFirst = await plan('First', 'ARCHIVED', inDays(-2))
  const replacedLast = await plan('Second', 'ARCHIVED', today)
  await plan('Next', 'ACTIVE', inDays(7))
  await session('open', inDays(1), { trainingWeekId: replacedLast.blocks[0]!.weeks[0]!.id })
  // Any later edit of the older one, or the end of its goal
  await prisma.trainingPlan.update({ where: { id: replacedFirst.id }, data: { name: 'Renamed' } })

  const state = await readPlanOfDay(userId, today)
  expect([state.plan?.name, state.nextPlan?.name]).toEqual(['Second', 'Next'])
})
