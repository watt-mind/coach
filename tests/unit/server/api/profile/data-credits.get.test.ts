import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const { requireAuthMock, getEffectiveUserIdMock, workoutFindFirst, wellnessFindFirst } = vi.hoisted(
  () => ({
    requireAuthMock: vi.fn(),
    getEffectiveUserIdMock: vi.fn(),
    workoutFindFirst: vi.fn(),
    wellnessFindFirst: vi.fn()
  })
)

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: requireAuthMock
}))

vi.mock('../../../../../server/utils/coaching', () => ({
  getEffectiveUserId: getEffectiveUserIdMock
}))

describe('GET /api/profile/data-credits', () => {
  let handler: (event: any) => Promise<any>

  beforeAll(async () => {
    vi.stubGlobal('defineEventHandler', (fn: any) => fn)
    vi.stubGlobal('defineRouteMeta', () => {})
    vi.stubGlobal('prisma', {
      workout: { findFirst: workoutFindFirst },
      wellness: { findFirst: wellnessFindFirst }
    })
    handler = (await import('../../../../../server/api/profile/data-credits.get')).default as any
  })

  afterAll(() => {
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    requireAuthMock.mockResolvedValue({ id: 'user-1' })
    getEffectiveUserIdMock.mockResolvedValue('user-1')
    workoutFindFirst.mockResolvedValue({ id: 'w-1' })
    wellnessFindFirst.mockResolvedValue(null)
  })

  it('requires profile:read scope via requireAuth before resolving effective user', async () => {
    const event = { context: {} }
    const result = await handler(event)

    expect(requireAuthMock).toHaveBeenCalledWith(event, ['profile:read'])
    expect(getEffectiveUserIdMock).toHaveBeenCalledWith(event)
    expect(result).toEqual({ garmin: true, strava: true })
  })

  it('propagates 403 when an OAuth token lacks profile:read', async () => {
    const err = Object.assign(new Error('Insufficient permissions'), { statusCode: 403 })
    requireAuthMock.mockRejectedValueOnce(err)

    await expect(handler({ context: {} })).rejects.toMatchObject({ statusCode: 403 })
    expect(getEffectiveUserIdMock).not.toHaveBeenCalled()
  })
})
