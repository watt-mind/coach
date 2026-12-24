import { expect, it, vi } from 'vitest'

const { rows } = vi.hoisted(() => ({
  rows: ['oauth-generic', 'resend'].map((provider) => ({
    provider,
    headers: { 'content-type': 'application/json', 'x-id': 'value' },
    query: { secret: 'value' }
  }))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { webhookLog: { findMany: async () => rows, count: async () => rows.length } }
}))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { isAdmin: true } })
}))

it('hides header and query values of app webhooks from admins (CW-567)', async () => {
  const { default: handler } = await import('../../../../../server/api/admin/webhooks.get')

  const { data } = await handler({ path: '/api/admin/webhooks' } as any)

  expect(data).toEqual([
    {
      provider: 'oauth-generic',
      headers: { 'content-type': 'application/json', 'x-id': '[REDACTED]' },
      query: { secret: '[REDACTED]' }
    },
    rows[1]
  ])
})
