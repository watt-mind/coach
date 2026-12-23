import { beforeEach, describe, expect, it, vi } from 'vitest'

import { redactOrphanedEmailDeliveries } from '../../../cli/email/redact-orphaned'

type Row = Record<string, any>
let rows: Row[]

const matches = (row: Row, where: Row): boolean =>
  Object.entries(where).every(([key, value]) => {
    if (key === 'OR') return value.some((item: Row) => matches(row, item))
    if (key === 'AND') return value.every((item: Row) => matches(row, item))
    if (value?.mode === 'insensitive') {
      const literal = value.equals.replace(/\\(.)/g, '$1')
      return String(row[key]).toLowerCase() === literal.toLowerCase()
    }
    if (value?.in) return value.in.includes(row[key])
    if (value?.notIn) return !value.notIn.includes(row[key])
    if (value?.startsWith) return String(row[key] ?? '').startsWith(value.startsWith)
    if (value && 'not' in value) return row[key] !== value.not
    return row[key] === value
  })
const emailDelivery = {
  count: vi.fn(async ({ where }: Row) => rows.filter((row) => matches(row, where)).length),
  findMany: vi.fn(async ({ where, take }: Row) =>
    rows.filter((row) => matches(row, where)).slice(0, take)
  ),
  updateMany: vi.fn(async ({ where, data }: Row) => {
    const found = rows.filter((row) => matches(row, where))
    found.forEach((row) => Object.assign(row, data))
    return { count: found.length }
  })
}
const $transaction = async (steps: Promise<unknown>[]) => Promise.all(steps)
const run = (options = {}) =>
  redactOrphanedEmailDeliveries({ emailDelivery, $transaction } as any, options)

const row = (id: string, overrides: Row = {}) => ({
  id,
  userId: null,
  templateKey: 'WorkoutAnalysisReady',
  toEmail: `${id}@example.com`,
  subject: 'Your ride',
  htmlBody: '<p>TSS 80</p>',
  idempotencyKey: `workout-analysis:${id}`,
  providerMessageId: `msg-${id}`,
  status: 'BOUNCED',
  ...overrides
})
const invite = (id: string, toEmail: string) =>
  row(id, { toEmail, templateKey: 'TeamInvite', idempotencyKey: `team-invite:${toEmail}:ABC` })

describe('email redact-orphaned', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    rows = [
      row('owned', { userId: 'user-1' }),
      invite('pending', 'new@example.com'),
      invite('joined', 'gone-0@example.com'),
      row('received', { idempotencyKey: 'workout-received:user|ride|2026' }),
      ...Array.from({ length: 700 }, (_, i) => row(`gone-${i}`))
    ]
  })

  it('only counts by default', async () => {
    const before = structuredClone(rows)
    await expect(run()).resolves.toEqual({ found: 701, redacted: 0, invites: 2 })
    expect(rows).toEqual(before)
    expect(emailDelivery.updateMany).not.toHaveBeenCalled()
  })

  it('matches an invitation address whatever its case (CW-1163)', async () => {
    rows = [row('gone', { toEmail: 'a_b@example.com' }), invite('joined', 'A_B@Example.com')]
    await run({ apply: true })

    expect(rows[1]).toMatchObject({ toEmail: '', idempotencyKey: null })
    const where = emailDelivery.updateMany.mock.calls.at(-1)![0].where
    expect(where.OR[1].OR).toEqual([
      { toEmail: { equals: 'a\\_b@example.com', mode: 'insensitive' } }
    ])
  })

  it('clears deliveries of deleted accounts in batches and can run again', async () => {
    const [owned, pending] = structuredClone(rows)
    await expect(run({ apply: true })).resolves.toEqual({ found: 701, redacted: 702, invites: 1 })

    expect(rows.slice(0, 2)).toEqual([owned, pending])
    expect(rows[2]).toMatchObject({ toEmail: '', idempotencyKey: null })
    expect(rows[3]).toMatchObject({ toEmail: '', idempotencyKey: null })
    expect(rows.at(-1)).toMatchObject({
      toEmail: '',
      subject: '',
      htmlBody: null,
      idempotencyKey: 'workout-analysis:gone-699',
      providerMessageId: 'msg-gone-699',
      status: 'BOUNCED'
    })
    await expect(run({ apply: true })).resolves.toMatchObject({ found: 0, redacted: 0 })
  })
})
