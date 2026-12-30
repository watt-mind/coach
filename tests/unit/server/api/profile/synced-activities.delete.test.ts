import { describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ refresh: vi.fn(), reclose: vi.fn(), findMany: vi.fn() }))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user-1' } }))
}))
vi.mock('../../../../../server/utils/acting-as-athlete', () => ({
  rejectWhileActingAsAthlete: vi.fn()
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    workout: { findMany: h.findMany },
    personalBest: {
      findMany: vi.fn(async () => []),
      deleteMany: vi.fn(async () => ({ count: 0 }))
    },
    fitFile: { deleteMany: vi.fn(async () => ({ count: 0 })) },
    user: { update: vi.fn() },
    $transaction: vi.fn(async () => ({
      workoutsDelete: { count: 1 },
      removedTypes: [],
      personalBestsDelete: { count: 0 }
    }))
  }
}))
vi.mock('../../../../../server/utils/date', () => ({
  getUserTimezone: vi.fn(async () => 'UTC'),
  getUserLocalDate: (_timezone: string, date: Date) =>
    new Date(`${date.toISOString().slice(0, 10)}T00:00:00Z`)
}))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: { recloseDays: h.reclose }
}))
vi.mock('../../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshStoredFuelingPlans: h.refresh
}))

describe('DELETE /api/profile/synced-activities', () => {
  it('refreshes the stored day targets of the removed activities (CW-1277)', async () => {
    const planned = new Date('2026-07-22T00:00:00Z')
    h.findMany.mockResolvedValue([
      { date: new Date('2026-07-21T18:00:00Z'), plannedWorkout: { date: planned } }
    ])

    const mod = await import('../../../../../server/api/profile/synced-activities.delete')
    await mod.default({} as any)

    expect(h.refresh).toHaveBeenCalledWith(
      'user-1',
      [new Date('2026-07-21T00:00:00Z'), planned],
      'SyncedActivitiesWipe'
    )
    // The ended days since then start from other fuel stores
    expect(h.reclose).toHaveBeenCalledWith('user-1', [new Date('2026-07-21T00:00:00Z'), planned])
  })
})
