import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recoverStaleEmailDeliveriesCron } from '../../../trigger/recover-stale-email-deliveries'
import { EmailDeliveryService } from '../../../server/utils/services/emailDeliveryService'

const db = vi.hoisted(() => ({ rows: [] as any[], suppressed: false }))
const send = vi.hoisted(() => vi.fn())

vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (definition: any) => definition,
  logger: { log: vi.fn(), error: vi.fn(), warn: vi.fn() }
}))
vi.mock('../../../server/utils/email', () => ({ getResend: () => ({ emails: { send } }) }))
vi.mock('../../../server/utils/db', () => {
  const matches = (row: any, where: any) =>
    Object.entries(where).every(([field, condition]: [string, any]) => {
      if (condition === null || typeof condition !== 'object') return row[field] === condition
      if ('in' in condition) return condition.in.includes(row[field])
      if ('not' in condition) return row[field] !== condition.not
      if ('lte' in condition) return row[field] <= condition.lte
      return row[field] > condition.gt
    })
  const write = (row: any, data: any) => Object.assign(row, { updatedAt: new Date() }, data)
  return {
    prisma: {
      user: { findUnique: async () => null },
      emailSuppression: { findFirst: async () => (db.suppressed ? { id: 's1' } : null) },
      emailDelivery: {
        findUnique: async ({ where }: any) => {
          const row = db.rows.find((item) => matches(item, where))
          return row ? { ...row } : null
        },
        findMany: async ({ where }: any) =>
          db.rows.filter((row) => matches(row, where)).map((row) => ({ ...row })),
        updateMany: async ({ where, data }: any) => {
          const selected = db.rows.filter((row) => matches(row, where))
          selected.forEach((row) => write(row, data))
          return { count: selected.length }
        },
        update: async ({ where, data }: any) => ({
          ...write(
            db.rows.find((row) => row.id === where.id),
            data
          )
        })
      }
    }
  }
})

const NOW = new Date('2026-12-23T12:00:00Z')
const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE

function seed(updatedAgo: number, createdAgo = updatedAgo) {
  const row = {
    id: `delivery-${db.rows.length}`,
    status: 'SENDING',
    toEmail: 'athlete@example.com',
    subject: 'Hi',
    htmlBody: '<p>Hi</p>',
    errorCode: null,
    createdAt: new Date(NOW.getTime() - createdAgo),
    updatedAt: new Date(NOW.getTime() - updatedAgo)
  }
  db.rows.push(row)
  return row
}

const run = async () => {
  const result = (recoverStaleEmailDeliveriesCron as any).run()
  await vi.runAllTimersAsync()
  return result
}

describe('recover-stale-email-deliveries-cron (CW-1021)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
    vi.stubEnv('DISABLE_EMAILS', '')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    db.rows = []
    db.suppressed = false
    // The provider returns the first result again for a key it already accepted.
    const accepted = new Map<string, string>()
    send.mockReset().mockImplementation(async (_email: any, { idempotencyKey }: any) => {
      if (!accepted.has(idempotencyKey)) accepted.set(idempotencyKey, `provider-${accepted.size}`)
      return { data: { id: accepted.get(idempotencyKey) }, error: null }
    })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('sends an interrupted delivery with its id as the idempotency key', async () => {
    const row = seed(15 * MINUTE)

    await expect(run()).resolves.toEqual({ success: true, expired: 0, sent: 1, failed: 0 })

    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ to: 'athlete@example.com', html: '<p>Hi</p>' }),
      { idempotencyKey: row.id }
    )
    expect(row).toMatchObject({ status: 'SENT', providerMessageId: 'provider-0' })
  })

  it('suppresses yesterday’s advice on recovery without a failed send', async () => {
    const row = Object.assign(seed(13 * HOUR), {
      templateKey: 'DailyRecommendation',
      audience: 'ENGAGEMENT',
      metadata: { localDay: '2026-12-22' }
    })
    await expect(run()).resolves.toMatchObject({ sent: 0, failed: 0 })
    expect(send).not.toHaveBeenCalled()
    expect(row).toMatchObject({
      status: 'SUPPRESSED',
      errorMessage: 'Daily recommendation expired'
    })
  })

  it('does not send again to an address that has since been suppressed', async () => {
    const row = seed(15 * MINUTE)
    db.suppressed = true

    await expect(run()).resolves.toMatchObject({ sent: 0, failed: 0 })

    expect(send).not.toHaveBeenCalled()
    expect(row).toMatchObject({ status: 'SUPPRESSED' })
  })

  it('stores the original result when the provider had already accepted the email', async () => {
    const row = seed(HOUR)
    const first = await send({}, { idempotencyKey: row.id })

    await run()

    expect(row).toMatchObject({ status: 'SENT', providerMessageId: first.data.id })
  })

  it('leaves a delivery that was updated less than 15 minutes ago', async () => {
    const row = seed(15 * MINUTE - 1, 30 * HOUR)

    await run()

    expect(send).not.toHaveBeenCalled()
    expect(row.status).toBe('SENDING')
  })

  it.each([
    [23 * HOUR - 1, 'SENT', null, 1],
    [23 * HOUR, 'FAILED', 'STALE_SENDING_EXPIRED', 0]
  ])('at an age of %i ms ends as %s', async (age, status, errorCode, calls) => {
    const row = seed(HOUR, age)

    await run()

    expect(row).toMatchObject({ status, errorCode })
    expect(send).toHaveBeenCalledTimes(calls)
  })

  it('sends once when two recoveries overlap', async () => {
    seed(HOUR)

    const results = await Promise.all([run(), run()])

    expect(send).toHaveBeenCalledTimes(1)
    expect(results.map((result) => result.sent).sort()).toEqual([0, 1])
  })

  it('continues after a failed send', async () => {
    const first = seed(HOUR)
    const second = seed(HOUR)
    send.mockResolvedValueOnce({ data: null, error: { message: 'bad', statusCode: 422 } })

    await expect(run()).resolves.toMatchObject({ sent: 1, failed: 1 })

    expect(first).toMatchObject({ status: 'FAILED', errorMessage: 'bad' })
    expect(second.status).toBe('SENT')
  })

  it.each([
    [
      'a rate limit',
      async () => ({ data: null, error: { message: 'slow down', statusCode: 429 } })
    ],
    [
      'a provider fault',
      async () => ({ data: null, error: { message: 'slow down', statusCode: 500 } })
    ],
    ['a network error', async () => Promise.reject(new Error('slow down'))]
  ])('tries again in a later run after %s', async (_name, reply) => {
    const row = seed(HOUR)
    send.mockImplementationOnce(reply)

    await expect(run()).resolves.toMatchObject({ sent: 0, failed: 1 })
    expect(row).toMatchObject({ status: 'SENDING', errorMessage: 'slow down' })

    vi.advanceTimersByTime(15 * MINUTE)
    await expect(run()).resolves.toMatchObject({ sent: 1, failed: 0 })
    expect(row).toMatchObject({ status: 'SENT', errorMessage: null })
  })

  it('stops trying after 23 hours', async () => {
    const row = seed(HOUR, 23 * HOUR - MINUTE)
    send.mockRejectedValue(new Error('down'))

    await run()
    vi.advanceTimersByTime(15 * MINUTE)
    await run()

    expect(send).toHaveBeenCalledTimes(1)
    expect(row).toMatchObject({ status: 'FAILED', errorCode: 'STALE_SENDING_EXPIRED' })
  })

  it('sends fewer than two emails per second', async () => {
    const times: number[] = []
    send.mockImplementation(async () => {
      times.push(Date.now())
      return { data: { id: 'provider' }, error: null }
    })
    for (let i = 0; i < 4; i++) seed(HOUR)

    await expect(run()).resolves.toMatchObject({ sent: 4 })

    times.slice(1).forEach((time, i) => expect(time - times[i]!).toBeGreaterThanOrEqual(500))
  })

  it('sends an expired delivery only by hand and keeps its mark when that fails', async () => {
    const row = seed(24 * HOUR)
    await run()
    await run()
    expect(send).not.toHaveBeenCalled()

    send.mockResolvedValueOnce({ data: null, error: { message: 'down', statusCode: 500 } })
    await expect(EmailDeliveryService.dispatch(row.id)).rejects.toThrow('down')
    expect(row).toMatchObject({ status: 'FAILED', errorCode: 'STALE_SENDING_EXPIRED' })

    await EmailDeliveryService.dispatch(row.id)
    expect(row).toMatchObject({ status: 'SENT', errorCode: null })
  })

  it('does nothing while emails are disabled', async () => {
    vi.stubEnv('DISABLE_EMAILS', 'true')
    const row = seed(30 * HOUR)

    await run()

    expect(send).not.toHaveBeenCalled()
    expect(row.status).toBe('SENDING')
  })
})
