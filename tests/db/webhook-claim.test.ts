import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { Prisma } from '@prisma/client'
import { claimPendingWebhookLogs, releaseClaimedWebhookLog } from '../../cli/worker/start'
import { prisma } from '../../server/utils/db'

const statusCounts = async () =>
  Object.fromEntries(
    (await prisma.webhookLog.groupBy({ by: ['status'], _count: true })).map((group) => [
      group.status,
      group._count
    ])
  )

describe('claiming webhook logs (CW-501)', () => {
  beforeEach(async () => {
    await prisma.webhookLog.deleteMany()
    await prisma.webhookLog.createMany({
      data: Array.from({ length: 40 }, (_, i) => ({
        id: `log-${String(i).padStart(2, '0')}`,
        provider: 'strava',
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, i))
      }))
    })
  })

  afterAll(async () => {
    await prisma.webhookLog.deleteMany()
    await prisma.$disconnect()
  })

  it('gives a second worker other rows while the claim of the first is still open', async () => {
    const { first, second } = await prisma.$transaction(async (tx) => {
      const first = await claimPendingWebhookLogs(tx, 10)
      // The first claim holds its row locks. Without SKIP LOCKED this one would wait for them.
      const second = await prisma.$transaction(async (other) => {
        await other.$executeRaw(Prisma.sql`SET LOCAL lock_timeout = '2s'`)
        return await claimPendingWebhookLogs(other, 10)
      })
      return { first, second }
    })

    const ids = (logs: { id: string }[]) => logs.map((log) => log.id).sort()
    expect(ids(first)).toEqual(Array.from({ length: 10 }, (_, i) => `log-0${i}`))
    expect(ids(second)).toEqual(Array.from({ length: 10 }, (_, i) => `log-1${i}`))
    expect(await statusCounts()).toEqual({ PENDING: 20, QUEUED: 20 })
  })

  it('claims every row exactly once when workers poll at the same time', async () => {
    const claims = await Promise.all(
      Array.from({ length: 8 }, () => claimPendingWebhookLogs(prisma, 10))
    )
    // Workers that found all rows locked got an empty batch, so poll once more for the rest.
    claims.push(await claimPendingWebhookLogs(prisma, 40))

    const ids = claims.flat().map((log) => log.id)
    expect(ids).toHaveLength(40)
    expect(new Set(ids).size).toBe(40)
    expect(await statusCounts()).toEqual({ QUEUED: 40 })
  })

  it('offers a released row again', async () => {
    const [log] = await claimPendingWebhookLogs(prisma, 1)
    await releaseClaimedWebhookLog(prisma, log!.id)

    expect((await claimPendingWebhookLogs(prisma, 1)).map((row) => row.id)).toEqual([log!.id])
  })
})
