import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  findGrant,
  inDays,
  limitedAthletes,
  owner,
  unlimitedAthletes
} from '../../../../mocks/structure-horizon'

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  grant: vi.fn(),
  workout: vi.fn(),
  enqueue: vi.fn()
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params?.[name])
vi.stubGlobal('readBody', async () => ({}))
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

vi.mock('../../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user-1' } }))
}))
vi.mock('../../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../../server/utils/db', () => ({
  prisma: {
    plannedWorkout: { findUnique: mocks.workout, findFirst: mocks.workout },
    user: { findUnique: mocks.user },
    partnerCampaignRedemption: { findFirst: mocks.grant }
  }
}))
vi.mock('../../../../../../server/utils/quotas/engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../../server/utils/quotas/engine')>()),
  checkQuota: vi.fn()
}))
vi.mock('../../../../../../server/utils/planned-workout-structure-trigger', () => ({
  enqueuePlannedWorkoutStructureGeneration: mocks.enqueue,
  enqueuePlannedWorkoutStructureAdjustment: mocks.enqueue
}))

describe.each([
  [
    'generate-structure',
    () => import('../../../../../../server/api/workouts/planned/[id]/generate-structure.post')
  ],
  ['adjust', () => import('../../../../../../server/api/workouts/planned/[id]/adjust.post')]
])('28-day limit of the %s endpoint', (_name, load) => {
  const request = async (user: object, grantEndsAt: Date | null, days: number) => {
    mocks.user.mockResolvedValue(user)
    mocks.grant.mockImplementation(findGrant(grantEndsAt))
    mocks.workout.mockResolvedValue({
      id: 'workout-1',
      userId: 'user-1',
      date: inDays(days),
      user: { ...user, timezone: 'UTC' }
    })
    const handler = (await load()).default as any
    return handler({ params: { id: 'workout-1' } })
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.enqueue.mockResolvedValue({ status: 'queued', runId: 'run-1' })
  })

  it.each(unlimitedAthletes)('accepts 29 days with %s', async (_case, user, grant) => {
    await expect(request(user, grant, 29)).resolves.toMatchObject({ success: true })
    expect(mocks.user).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'user-1' } }))
  })

  it.each(limitedAthletes)('refuses 29 days with %s', async (_case, user, grant) => {
    await expect(request(user, grant, 29)).rejects.toMatchObject({ statusCode: 403 })
    expect(mocks.enqueue).not.toHaveBeenCalled()
  })

  it('accepts exactly 28 days on the free plan', async () => {
    await expect(request(owner(), null, 28)).resolves.toMatchObject({ success: true })
  })
})
