import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message), { statusCode: err.statusCode })
)
vi.stubGlobal('readBody', async () => ({}))

const requireAuthMock = vi.fn()
const createAppWebHandoffMock = vi.fn()
const sanitizeReturnToMock = vi.fn((value: unknown) => (typeof value === 'string' ? value : '/'))
const siteOriginForEventMock = vi.fn(() => 'https://app.example.com')

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: requireAuthMock
}))

vi.mock('../../../../../server/utils/app-web-handoff', () => ({
  createAppWebHandoff: (...args: unknown[]) => (createAppWebHandoffMock as any)(...args),
  sanitizeReturnTo: (...args: unknown[]) => (sanitizeReturnToMock as any)(...args),
  siteOriginForEvent: (...args: unknown[]) => (siteOriginForEventMock as any)(...args)
}))

const getHandler = async () =>
  (await import('../../../../../server/api/auth/app-web-handoff.post')).default

describe('POST /api/auth/app-web-handoff (CW-669)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('mints a handoff URL for session/API-key auth', async () => {
    const handler = await getHandler()
    const event = { context: {} } as any

    requireAuthMock.mockResolvedValue({ id: 'user-1' })
    createAppWebHandoffMock.mockResolvedValue({ code: 'code-abc', expiresIn: 60 })

    const result = await handler(event)

    expect(requireAuthMock).toHaveBeenCalledWith(event, ['profile:write'], {
      allowOAuth: 'official'
    })
    expect(createAppWebHandoffMock).toHaveBeenCalledWith('user-1')
    expect(result).toEqual({
      url: 'https://app.example.com/api/auth/app-web-handoff/consume?code=code-abc&returnTo=%2F',
      expiresIn: 60
    })
  })

  it('rejects a coaching session without minting a code', async () => {
    const handler = await getHandler()
    requireAuthMock.mockResolvedValue({ id: 'athlete-1' })

    await expect(
      handler({
        context: {
          authType: 'session',
          session: { user: { id: 'athlete-1', isCoaching: true, originalUserId: 'coach-1' } }
        }
      } as any)
    ).rejects.toMatchObject({ statusCode: 403 })
    expect(createAppWebHandoffMock).not.toHaveBeenCalled()
  })

  it.each([
    ['own session', { authType: 'session', session: { user: { id: 'user-1' } } }],
    ['API key', { authType: 'api_key' }]
  ])('still mints for an %s', async (_name, context) => {
    const handler = await getHandler()
    requireAuthMock.mockResolvedValue({ id: 'user-1' })
    createAppWebHandoffMock.mockResolvedValue({ code: 'code-abc', expiresIn: 60 })

    await handler({ context } as any)

    expect(createAppWebHandoffMock).toHaveBeenCalledWith('user-1')
  })

  it('mints no code during admin impersonation', async () => {
    const handler = await getHandler()
    requireAuthMock.mockResolvedValue({ id: 'user-1' })
    const session = { user: { id: 'user-1', isImpersonating: true } }

    await expect(
      handler({ context: { authType: 'session', session } } as any)
    ).rejects.toMatchObject({ statusCode: 403 })
    expect(createAppWebHandoffMock).not.toHaveBeenCalled()
  })

  it('mints no code when the guard refuses a third-party token', async () => {
    const handler = await getHandler()
    const forbidden = Object.assign(
      new Error('OAuth bearer tokens are not accepted on this endpoint'),
      { statusCode: 403 }
    )
    requireAuthMock.mockRejectedValue(forbidden)

    await expect(handler({} as any)).rejects.toMatchObject({ statusCode: 403 })
    expect(requireAuthMock).toHaveBeenCalledWith(expect.anything(), ['profile:write'], {
      allowOAuth: 'official'
    })
    expect(createAppWebHandoffMock).not.toHaveBeenCalled()
  })
})
