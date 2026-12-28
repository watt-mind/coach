import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { createEventForUser, updateEventForUser } from '../../server/utils/event-service'
import { movePlannedWorkoutForUser } from '../../server/utils/planned-workout-service'
import { IntervalsService } from '../../server/utils/services/intervalsService'
import { formatDateUTC } from '../../server/utils/date'

vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn(async () => {}) }))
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

it('leaves a day alone on which a session is completed or skipped', async () => {
  await session('done', today, { completed: true, completionStatus: 'COMPLETED' })
  await session('open', today)
  await createEventForUser(userId, { title: 'Race', date: today } as any)
  expect(await left()).toEqual(['done', 'open'])
})

it('keeps training during a long event without a priority, as the generators do', async () => {
  await session('camp', inDays(12))
  await createEventForUser(userId, {
    title: 'Camp',
    priority: null,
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
})
