import { beforeEach, expect, it, vi } from 'vitest'
import { USER_LOCK_TRANSACTION } from '../../../../server/utils/user-lock'
import {
  createEventForUser,
  deleteEventForUser,
  updateEventForUser
} from '../../../../server/utils/event-service'
import { publishActivityEvent } from '../../../../server/utils/activity-realtime'

const { prisma, refresh, repository } = vi.hoisted(() => {
  const prisma: any = {
    integration: { findFirst: vi.fn(async () => null) },
    event: { findUnique: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(async (run: any) => run(prisma))
  }
  return {
    prisma,
    refresh: vi.fn(),
    repository: { create: vi.fn(), update: vi.fn(), delete: vi.fn() }
  }
})
vi.mock('../../../../server/utils/race-day-sessions', () => ({
  clearNewRaceDays: vi.fn(async () => ({ dates: [], queuedRemovals: 0 }))
}))
vi.mock('../../../../server/utils/db', () => ({ prisma }))
vi.mock('../../../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))
vi.mock('../../../../server/utils/goal-deadlines', () => ({
  keepGoalDeadlines: (_user: string, _where: unknown, run: () => unknown) => run()
}))
vi.mock('../../../../server/utils/intervals-sync', () => ({ syncEventToIntervals: vi.fn() }))
vi.mock('../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshStoredFuelingPlans: refresh
}))
vi.mock('../../../../server/utils/planned-workout-service', () => ({
  processQueuedRemovals: vi.fn(),
  updateWorkoutOfRace: vi.fn(async () => [])
}))
vi.mock('../../../../server/utils/repositories/eventRepository', () => ({
  eventRepository: repository
}))

const april = new Date('2027-04-03T00:00:00Z')
const may = new Date('2027-05-01T00:00:00Z')
const stored = { id: 'race', userId: 'user-1', source: null, externalId: null, date: april }

beforeEach(() => vi.clearAllMocks())

it('refreshes the targets of the days that gain or lose a race', async () => {
  repository.create.mockResolvedValue(stored)
  await createEventForUser('user-1', { title: 'Race', date: april })
  expect(refresh).toHaveBeenLastCalledWith('user-1', [april], 'EventChange')

  prisma.event.findUnique.mockResolvedValue(stored)
  repository.update.mockResolvedValue({ ...stored, date: may })
  await updateEventForUser('user-1', 'race', { date: may })
  expect(refresh).toHaveBeenLastCalledWith('user-1', [april, may], 'EventChange')

  await deleteEventForUser('user-1', stored as any)
  expect(refresh).toHaveBeenLastCalledWith('user-1', [april], 'EventChange')
})

it('gives each change more than the default five seconds to wait for the lock', async () => {
  repository.create.mockResolvedValue(stored)
  repository.update.mockResolvedValue(stored)
  prisma.event.findUnique.mockResolvedValue(stored)

  await createEventForUser('user-1', { title: 'Race', date: april })
  await updateEventForUser('user-1', 'race', { date: may })
  await deleteEventForUser('user-1', stored as any)

  expect(prisma.$transaction.mock.calls.map(([, options]: any) => options)).toEqual(
    Array(3).fill(USER_LOCK_TRANSACTION)
  )
})

it('tells open pages about every change of a race, also without a workout', async () => {
  repository.create.mockResolvedValue(stored)
  repository.update.mockResolvedValue({ ...stored, date: may })
  prisma.event.findUnique.mockResolvedValue(stored)
  const changes = [
    () => createEventForUser('user-1', { title: 'Race', date: april }),
    () => updateEventForUser('user-1', 'race', { date: may }),
    () => deleteEventForUser('user-1', stored as any)
  ]

  for (const change of changes) {
    vi.mocked(publishActivityEvent).mockClear()
    await change()
    expect(publishActivityEvent).toHaveBeenCalledExactlyOnceWith('user-1', {
      scope: 'calendar',
      entityType: 'bulk',
      reason: 'bulk_changed'
    })
  }
})
