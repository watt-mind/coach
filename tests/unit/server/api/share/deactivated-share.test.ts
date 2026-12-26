import { beforeEach, describe, expect, it, vi } from 'vitest'

const { findUniqueToken, findUniqueWorkout } = vi.hoisted(() => ({
  findUniqueToken: vi.fn(),
  findUniqueWorkout: vi.fn()
}))

const mockPrisma = {
  shareToken: { findUnique: findUniqueToken },
  workout: { findUnique: findUniqueWorkout }
}

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getRouterParam', () => 'tok_123')
vi.stubGlobal('getQuery', () => ({}))
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('prisma', mockPrisma)

vi.mock('../../../../../server/utils/db', () => ({
  prisma: mockPrisma
}))

describe('share endpoints hide deactivated accounts', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each([
    [
      'GET /api/share/[token]',
      'WORKOUT',
      () => import('../../../../../server/api/share/[token].get')
    ],
    [
      'GET /api/share/chat/[token]',
      'CHAT_ROOM',
      () => import('../../../../../server/api/share/chat/[token].get')
    ],
    [
      'GET /api/share/workouts/[token]',
      'WORKOUT',
      () => import('../../../../../server/api/share/workouts/[token].get')
    ],
    [
      'GET /api/share/workouts/[token]/image',
      'WORKOUT',
      () => import('../../../../../server/api/share/workouts/[token]/image.get')
    ],
    [
      'GET /api/share/workouts/[token]/intervals',
      'WORKOUT',
      () => import('../../../../../server/api/share/workouts/[token]/intervals.get')
    ],
    [
      'GET /api/share/workouts/[token]/power-curve',
      'WORKOUT',
      () => import('../../../../../server/api/share/workouts/[token]/power-curve.get')
    ],
    [
      'GET /api/share/workouts/[token]/streams',
      'WORKOUT',
      () => import('../../../../../server/api/share/workouts/[token]/streams.get')
    ]
  ])('%s returns 404 when the share owner is deactivated', async (_label, resourceType, load) => {
    const deactivatedAt = new Date('2026-01-01T00:00:00Z')
    findUniqueToken.mockResolvedValueOnce({
      token: 'tok_123',
      resourceType,
      resourceId: 'res_1',
      userId: 'user_1',
      expiresAt: null,
      user: {
        name: 'Deactivated Athlete',
        image: null,
        weightUnits: 'Kilograms',
        deactivatedAt
      }
    })
    findUniqueWorkout.mockResolvedValueOnce({
      id: 'res_1',
      title: 'Ride',
      user: { name: 'Deactivated Athlete', image: null, deactivatedAt }
    })

    const handler = (await load()).default as any
    await expect(
      handler({ context: { params: { token: 'tok_123' } } } as any)
    ).rejects.toMatchObject({ statusCode: 404 })
  })
})
