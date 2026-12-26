import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  sendMock,
  createInviteMock,
  revokeMock,
  getTeamDetailsMock,
  checkAccessMock,
  setStatusMock
} = vi.hoisted(() => ({
  sendMock: vi.fn(),
  createInviteMock: vi.fn(),
  revokeMock: vi.fn(),
  getTeamDetailsMock: vi.fn(),
  checkAccessMock: vi.fn(),
  setStatusMock: vi.fn()
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getRouterParam', () => 'team-1')
vi.mock('#app/composables/ssr', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  setResponseStatus: setStatusMock
}))
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message), { statusCode: err.statusCode })
)

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'coach-1' }))
}))
vi.mock('../../../../../server/utils/team-invite-email', () => ({
  sendTeamInviteEmail: sendMock
}))
vi.mock('../../../../../server/utils/repositories/teamRepository', () => ({
  teamRepository: {
    checkTeamAccess: checkAccessMock,
    createTeamInvite: createInviteMock,
    getTeamDetails: getTeamDetailsMock,
    revokeInvite: revokeMock
  }
}))

const invite = {
  id: 'invite-1',
  code: 'TEAMCODE12',
  email: 'athlete@example.test',
  role: 'ATHLETE'
}

async function post(body: Record<string, unknown> = { email: invite.email, role: 'ATHLETE' }) {
  const { default: handler } =
    await import('../../../../../server/api/coaching/teams/[id]/invites.post')
  return handler({ body, context: {} } as any)
}

describe('POST /api/coaching/teams/[id]/invites delivery check', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    checkAccessMock.mockResolvedValue(true)
    createInviteMock.mockResolvedValue(invite)
    getTeamDetailsMock.mockResolvedValue({ id: 'team-1', name: 'Summit' })
  })

  it.each([
    ['sent', { success: true, status: 'SENT' }],
    ['queued', { success: true, status: 'QUEUED' }],
    ['a duplicate of a delivered email', { success: true, skipped: true, status: 'DELIVERED' }]
  ])('returns 201 and keeps the invite when email is %s', async (_label, result) => {
    sendMock.mockResolvedValue(result)

    await expect(post()).resolves.toEqual(invite)
    expect(setStatusMock).toHaveBeenCalledWith(expect.anything(), 201)
    expect(revokeMock).not.toHaveBeenCalled()
  })

  it.each([
    ['failed', { success: false, error: 'provider_error' }],
    ['skipped', undefined],
    ['suppressed', { success: true, skipped: true, status: 'SUPPRESSED' }],
    ['bounced', { success: true, skipped: true, status: 'BOUNCED' }]
  ])('revokes the invite and returns 500 when email is %s', async (_label, result) => {
    sendMock.mockResolvedValue(result)

    await expect(post()).rejects.toMatchObject({
      statusCode: 500,
      message: 'Failed to send invitation email'
    })
    expect(revokeMock).toHaveBeenCalledWith('team-1', 'invite-1')
    expect(setStatusMock).not.toHaveBeenCalled()
  })
})
