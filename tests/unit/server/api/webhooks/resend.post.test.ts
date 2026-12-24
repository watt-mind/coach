import { Webhook } from 'svix'
import { beforeEach, expect, it, vi } from 'vitest'

const secret = `whsec_${Buffer.from('0123456789abcdef01234567').toString('base64')}`
const { dispatchTask, logWebhookRequest } = vi.hoisted(() => ({
  dispatchTask: vi.fn(),
  logWebhookRequest: vi.fn(async () => ({ id: 'log_1' }))
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('readRawBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => err)
vi.stubGlobal('sendError', (_event: any, err: any) => err)
vi.mock('#app/nuxt', () => ({ useRuntimeConfig: () => ({ resendWebhookSecret: secret }) }))
vi.mock('../../../../../server/utils/webhook-logger', () => ({ logWebhookRequest }))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask }))

const message = {
  type: 'email.delivered',
  created_at: '2026-01-02T03:04:05Z',
  data: { email_id: 'email_1' }
}
const signed = JSON.stringify(message)

async function deliver(body: string) {
  const { default: handler } = await import('../../../../../server/api/webhooks/resend.post')
  const now = new Date()
  const headers = {
    'svix-id': 'msg_1',
    'svix-timestamp': String(Math.floor(now.getTime() / 1000)),
    'svix-signature': new Webhook(secret).sign('msg_1', now, signed)
  }
  return (handler as any)({ body, node: { req: { headers } } })
}

beforeEach(() => vi.clearAllMocks())

it('logs and dispatches the content of a signed message', async () => {
  expect(await deliver(signed)).toEqual({ success: true })
  expect(logWebhookRequest).toHaveBeenCalledWith(
    expect.objectContaining({ eventType: 'email.delivered', payload: message })
  )
  expect(dispatchTask).toHaveBeenCalledWith('process-resend-webhook', {
    webhookLogId: 'log_1',
    type: 'email.delivered',
    data: { email_id: 'email_1' },
    createdAt: '2026-01-02T03:04:05Z'
  })
})

it('refuses a message that was changed after signing', async () => {
  expect(await deliver(signed.replace('email_1', 'email_2'))).toMatchObject({ statusCode: 400 })
  expect(dispatchTask).not.toHaveBeenCalled()
})
