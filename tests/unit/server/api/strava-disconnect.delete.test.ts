import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getServerSession } from '../../../../server/utils/session'

const { prisma } = vi.hoisted(() => ({
  prisma: {
    user: { findUnique: vi.fn() },
    integration: { findFirst: vi.fn(), delete: vi.fn() }
  }
}))
vi.mock('../../../../server/utils/db', () => ({ prisma }))
vi.mock('../../../../server/utils/session', () => ({ getServerSession: vi.fn() }))

const integration = { id: 'int-1', accessToken: 'access-1', refreshToken: 'refresh-1' }
const fetchMock = vi.fn()
let logged: ReturnType<typeof vi.spyOn>

const disconnect = async () => {
  const { default: handler } =
    await import('../../../../server/api/integrations/strava/disconnect.delete')
  return handler({} as any)
}

describe('DELETE /api/integrations/strava/disconnect (CW-797)', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
    vi.stubGlobal('defineRouteMeta', () => {})
    vi.stubGlobal('createError', (error: any) => Object.assign(new Error(error.message), error))
    vi.stubGlobal('prisma', prisma)
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('STRAVA_CLIENT_ID', 'client')
    vi.stubEnv('STRAVA_CLIENT_SECRET', 'secret')
    logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(getServerSession).mockResolvedValue({ user: { email: 'a@example.com' } } as any)
    prisma.user.findUnique.mockResolvedValue({ id: 'user-1' })
    prisma.integration.findFirst.mockResolvedValue(integration)
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }))
  })
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it.each([
    ['refresh-1', 'refresh-1'],
    [null, 'access-1']
  ])('revokes at Strava before deleting (refresh token: %s)', async (refreshToken, token) => {
    prisma.integration.findFirst.mockResolvedValue({ ...integration, refreshToken })

    expect(await disconnect()).toMatchObject({ success: true })

    const [url, options] = fetchMock.mock.calls[0]!
    expect(url).toBe('https://www.strava.com/oauth/revoke')
    expect(options).toMatchObject({
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from('client:secret').toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: `token=${token}`
    })
    expect(prisma.integration.findFirst).toHaveBeenCalledWith({
      where: { userId: 'user-1', provider: 'strava' }
    })
    expect(prisma.integration.delete).toHaveBeenCalledWith({ where: { id: 'int-1' } })
    expect(fetchMock.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.integration.delete.mock.invocationCallOrder[0]!
    )
  })

  it.each([
    [
      'Strava is unavailable',
      () => fetchMock.mockResolvedValue(new Response('x', { status: 503 }))
    ],
    ['the network fails', () => fetchMock.mockRejectedValue(new Error('refresh-1 unreachable'))],
    [
      'Strava rejects the app credentials',
      () =>
        fetchMock.mockResolvedValue(
          Response.json({ errors: [{ resource: 'Application', code: 'invalid' }] }, { status: 401 })
        )
    ],
    ['app credentials are missing', () => vi.stubEnv('STRAVA_CLIENT_SECRET', '')]
  ])('keeps the connection for a retry when %s, without logging tokens', async (_, arrange) => {
    arrange()

    await expect(disconnect()).rejects.toMatchObject({
      statusCode: 502,
      message: expect.stringContaining('try again')
    })
    expect(prisma.integration.delete).not.toHaveBeenCalled()
    expect(logged).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(logged.mock.calls)).not.toMatch(/refresh-1|access-1|secret/)
  })

  it.each([
    [401, { message: 'Authorization Error' }],
    [400, { error: 'invalid_token' }]
  ])('disconnects when Strava already rejects the token (%i)', async (status, body) => {
    fetchMock.mockResolvedValue(Response.json(body, { status }))

    expect(await disconnect()).toMatchObject({ success: true })
    expect(prisma.integration.delete).toHaveBeenCalledTimes(1)
  })

  it('contacts Strava only for a signed-in user with a connection', async () => {
    prisma.integration.findFirst.mockResolvedValue(null)
    await expect(disconnect()).rejects.toThrow('Strava integration not found')
    vi.mocked(getServerSession).mockResolvedValue(null)
    await expect(disconnect()).rejects.toMatchObject({ statusCode: 401 })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(prisma.integration.delete).not.toHaveBeenCalled()
  })
})
