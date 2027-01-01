import { describe, expect, it, vi } from 'vitest'

import { findProductNewsRecipients, stopReason } from '../../../cli/email/product-news'

vi.mock('../../../server/utils/db', () => ({ prisma: {} }))
vi.mock('../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))

const user = (id: string, seen: string, email = `${id}@example.com`) => ({
  id,
  email,
  name: null,
  createdAt: new Date('2026-01-01'),
  lastLoginAt: new Date(seen),
  sessions: [],
  oauthTokens: []
})

describe('product news', () => {
  it('leaves out suppressed and served accounts, and puts confirmed addresses first', async () => {
    const findUsers = vi
      .fn()
      .mockResolvedValue([
        user('new', '2026-12-30'),
        user('old', '2026-03-01'),
        user('recent', '2026-12-01'),
        user('served', '2026-12-29'),
        user('off', '2026-12-29', 'Off@Example.com')
      ])
    const db = {
      user: { findMany: findUsers },
      emailSuppression: { findMany: vi.fn().mockResolvedValue([{ email: 'off@example.com' }]) },
      emailDelivery: {
        findMany: vi.fn(({ where }) =>
          Promise.resolve(
            where.idempotencyKey
              ? [{ userId: 'served' }]
              : [{ userId: 'old' }, { userId: 'recent' }, { userId: 'served' }]
          )
        )
      }
    }
    const recipients = await findProductNewsRecipients(db as any)
    expect(recipients.map(({ id }) => id)).toEqual(['recent', 'old', 'new'])
    expect(findUsers.mock.calls[0]![0].where).toMatchObject({
      createdAt: { lt: new Date('2026-12-31T15:51:00Z') },
      deactivatedAt: null,
      emailStatus: 'VALID',
      emailPreferences: {
        none: { channel: 'EMAIL', OR: [{ globalUnsubscribe: true }, { productUpdates: false }] }
      }
    })
  })

  it.each([
    [{ sent: 100, bounced: 2, complained: 0 }, false],
    [{ sent: 100, bounced: 3, complained: 0 }, true],
    [{ sent: 1000, bounced: 5, complained: 0 }, false],
    [{ sent: 1000, bounced: 0, complained: 1 }, true]
  ])('stops at trouble: %o', (result, stops) => {
    expect(stopReason(result) !== null).toBe(stops)
  })
})
