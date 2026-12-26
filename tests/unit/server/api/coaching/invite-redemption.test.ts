import { beforeEach, describe, expect, it, vi } from 'vitest'

const { rateLimitMock, acceptInviteMock, addByCodeMock, checkTeamAccessMock, connectCodeMock } =
  vi.hoisted(() => ({
    rateLimitMock: vi.fn(),
    acceptInviteMock: vi.fn(),
    addByCodeMock: vi.fn(),
    checkTeamAccessMock: vi.fn(),
    connectCodeMock: vi.fn()
  }))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getRouterParam', (event: any, key: string) => event.params?.[key])
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message), { statusCode: err.statusCode })
)

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/invite-redemption-rate-limit', () => ({
  enforceInviteRedemptionRateLimit: rateLimitMock
}))
vi.mock('../../../../../server/utils/repositories/teamRepository', () => ({
  teamRepository: {
    acceptInvite: acceptInviteMock,
    checkTeamAccess: checkTeamAccessMock,
    addAthleteToTeamByPersonalCode: addByCodeMock
  }
}))
vi.mock('../../../../../server/utils/repositories/coachingRepository', () => ({
  coachingRepository: {
    connectAthleteWithCode: connectCodeMock
  }
}))

describe('invite redemption rate limiting and code normalization', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    checkTeamAccessMock.mockResolvedValue(true)
    acceptInviteMock.mockResolvedValue({ id: 'member-1' })
    addByCodeMock.mockResolvedValue({ id: 'member-2' })
    connectCodeMock.mockResolvedValue({ success: true })
  })

  it('enforces the invite rate limiter and normalizes codes on POST /api/coaching/teams/accept', async () => {
    const { default: handler } =
      await import('../../../../../server/api/coaching/teams/accept.post')
    const event = { body: { code: ' ab12cd34 ' }, context: {} } as any

    await handler(event)

    expect(rateLimitMock).toHaveBeenCalledWith(event, 'user-1')
    expect(acceptInviteMock).toHaveBeenCalledWith('user-1', 'AB12CD34')
  })

  it('keeps older 6-character team invite codes working on POST /api/coaching/teams/accept', async () => {
    const { default: handler } =
      await import('../../../../../server/api/coaching/teams/accept.post')
    const event = { body: { code: 'ab12cd' }, context: {} } as any

    await handler(event)

    expect(acceptInviteMock).toHaveBeenCalledWith('user-1', 'AB12CD')
  })

  it('enforces the invite rate limiter and normalizes codes on POST /api/coaching/teams/[id]/join-by-code', async () => {
    const { default: handler } =
      await import('../../../../../server/api/coaching/teams/[id]/join-by-code.post')
    const event = { params: { id: 'team-1' }, body: { code: ' ab12cd ' }, context: {} } as any

    await handler(event)

    expect(rateLimitMock).toHaveBeenCalledWith(event, 'user-1')
    expect(addByCodeMock).toHaveBeenCalledWith('team-1', 'user-1', 'AB12CD')
  })

  it('normalizes whitespace and casing on POST /api/coaching/athletes/connect', async () => {
    const { default: handler } =
      await import('../../../../../server/api/coaching/athletes/connect.post')
    const event = { body: { code: '  ab12cd34  ' }, context: {} } as any

    await handler(event)

    expect(rateLimitMock).toHaveBeenCalledWith(event, 'user-1')
    expect(connectCodeMock).toHaveBeenCalledWith('user-1', 'AB12CD34')
  })
})
