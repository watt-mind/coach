import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sendToUserLocal = vi.hoisted(() => vi.fn())
vi.mock('../../../../../server/utils/ws-state', () => ({ sendToUserLocal }))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('readBody', (event: any) => event.body)
vi.stubGlobal('getRequestHeader', (event: any, key: string) => event.headers[key])
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.statusMessage), err))

const send = async (token?: string) => {
  const { default: handler } =
    await import('../../../../../server/api/internal/send-notification.post')
  return (handler as any)({
    headers: token ? { 'x-internal-api-token': token } : {},
    body: { userId: 'user-1', data: { type: 'notification_new' } }
  })
}

describe('POST /api/internal/send-notification (CW-635)', () => {
  let errorLog: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('INTERNAL_API_TOKEN', 'receiver-secret')
    errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    errorLog.mockRestore()
    vi.unstubAllEnvs()
  })

  it('delivers with the shared token', async () => {
    sendToUserLocal.mockReturnValue(2)
    await expect(send('receiver-secret')).resolves.toEqual({ success: true, deliveredCount: 2 })
    expect(sendToUserLocal).toHaveBeenCalledWith('user-1', { type: 'notification_new' })
    expect(errorLog).not.toHaveBeenCalled()
  })

  it.each([
    ['token_mismatch', 'receiver-secret', 'caller-secret', { reason: 'token_mismatch' }],
    ['receiver_token_missing', '', 'caller-secret', { reason: 'receiver_token_missing' }],
    ['caller_token_missing', 'receiver-secret', undefined, undefined]
  ])('rejects and logs %s', async (reason, receiver, caller, data) => {
    vi.stubEnv('INTERNAL_API_TOKEN', receiver)
    const error: any = await send(caller).catch((err: unknown) => err)

    expect(error.statusCode).toBe(401)
    expect(error.data).toEqual(data)
    expect(sendToUserLocal).not.toHaveBeenCalled()
    expect(errorLog).toHaveBeenCalledTimes(1)
    expect(errorLog.mock.calls[0]![1]).toMatchObject({ reason })

    const visible = JSON.stringify([errorLog.mock.calls, error, error.message])
    expect(visible).not.toContain('receiver-secret')
    expect(visible).not.toContain('caller-secret')
  })
})
