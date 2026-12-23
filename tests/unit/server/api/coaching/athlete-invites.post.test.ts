import { beforeEach, describe, expect, it, vi } from 'vitest'

const { sendMock, createInviteMock, revokeMock, setStatusMock } = vi.hoisted(() => ({
  sendMock: vi.fn(),
  createInviteMock: vi.fn(),
  revokeMock: vi.fn(),
  setStatusMock: vi.fn()
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readValidatedBody', async (event: any, parse: any) => parse(event.body))
// The test transform resolves setResponseStatus to Nuxt's app composable.
vi.mock('#app/composables/ssr', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  setResponseStatus: setStatusMock
}))
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message), { statusCode: err.statusCode })
)
vi.stubGlobal('coachingRepository', {
  createAthleteInviteForCoach: createInviteMock,
  revokeAthleteInviteForCoach: revokeMock
})

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'coach-1' }))
}))

vi.mock('../../../../../server/utils/coach-athlete-invite-email', () => ({
  sendCoachAthleteInviteEmail: sendMock
}))

const invite = {
  id: 'invite-1',
  code: 'CODE1234',
  email: 'athlete@example.test',
  coach: { name: 'Test Coach', email: 'coach@example.test' }
}

async function post(body: { email?: string } = { email: invite.email }) {
  const { default: handler } =
    await import('../../../../../server/api/coaching/athletes/invites.post')
  return handler({ body, context: {} } as any)
}

describe('POST /api/coaching/athletes/invites (CW-977)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    createInviteMock.mockResolvedValue(invite)
  })

  it.each([
    ['sent', { success: true, status: 'SENT' }],
    ['queued', { success: true, status: 'QUEUED' }],
    ['a duplicate of a delivered email', { success: true, skipped: true, status: 'DELIVERED' }]
  ])('returns 201 and keeps the invite when the email is %s', async (_name, result) => {
    sendMock.mockResolvedValue(result)

    await expect(post()).resolves.toEqual(invite)

    expect(setStatusMock).toHaveBeenCalledWith(expect.anything(), 201)
    expect(revokeMock).not.toHaveBeenCalled()
  })

  it.each([
    ['failed', { success: false, error: 'invalid_from_address' }],
    ['skipped (suppressed or preference-blocked)', undefined],
    ['a duplicate of a suppressed email', { success: true, skipped: true, status: 'SUPPRESSED' }],
    ['a duplicate of a bounced email', { success: true, skipped: true, status: 'BOUNCED' }]
  ])('revokes the invite and fails when the email is %s', async (_name, result) => {
    sendMock.mockResolvedValue(result)

    await expect(post()).rejects.toMatchObject({
      statusCode: 500,
      message: 'Failed to send invitation email'
    })

    expect(revokeMock).toHaveBeenCalledWith('coach-1', 'invite-1')
    expect(setStatusMock).not.toHaveBeenCalled()
  })

  it('revokes the invite when sending throws', async () => {
    sendMock.mockRejectedValue(new Error('Render API failed'))

    await expect(post()).rejects.toMatchObject({ statusCode: 500, message: 'Render API failed' })

    expect(revokeMock).toHaveBeenCalledWith('coach-1', 'invite-1')
  })

  it('creates a public invite link without sending an email', async () => {
    createInviteMock.mockResolvedValue({ ...invite, email: null })

    await expect(post({})).resolves.toMatchObject({ email: null })

    expect(sendMock).not.toHaveBeenCalled()
    expect(setStatusMock).toHaveBeenCalledWith(expect.anything(), 201)
  })
})
