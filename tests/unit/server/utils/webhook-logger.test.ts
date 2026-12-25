import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  finishQueuedWebhook,
  logWebhookRequest,
  updateWebhookStatus
} from '../../../../server/utils/webhook-logger'
import { buildWebhookJob } from '../../../../cli/worker/start'

const { row, createSpy, updateSpy } = vi.hoisted(() => ({
  row: new Map<string, unknown>(),
  createSpy: vi.fn(),
  updateSpy: vi.fn()
}))

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    webhookLog: {
      create: (args: any) => {
        createSpy(args)
        return Promise.resolve({ id: 'log-created' })
      },
      // Like Prisma, a field left undefined keeps its stored value.
      update: async (args: any) => {
        updateSpy(args)
        for (const [key, value] of Object.entries(args.data)) {
          if (value !== undefined) row.set(key, value)
        }
        return { id: args.where.id }
      },
      updateMany: async ({ where, data }: any) => {
        if (row.get('status') !== where.status) return
        for (const [key, value] of Object.entries(data)) row.set(key, value)
      }
    }
  }
}))

describe('updateWebhookStatus', () => {
  beforeEach(() => row.clear())

  it.each(['SECRET_MATCHED', 'SECRET_MISMATCH', 'NO_SECRET_PROVIDED'])(
    'keeps the %s verdict on a processed row and leaves error empty',
    async (secretStatus) => {
      row.set('provider', 'oauth-generic').set('secretStatus', secretStatus).set('error', null)
      const { jobData } = buildWebhookJob(Object.fromEntries(row) as any)
      expect(jobData.secretMatched).toBe(secretStatus === 'SECRET_MATCHED')

      await updateWebhookStatus('log-1', 'PROCESSED', 'Captured data for app')

      expect(Object.fromEntries(row)).toMatchObject({
        status: 'PROCESSED',
        secretStatus,
        error: null,
        message: 'Captured data for app'
      })
    }
  )

  it('stores a failure in error and clears it when a retry succeeds', async () => {
    await updateWebhookStatus('log-1', 'FAILED', 'boom')
    expect(Object.fromEntries(row)).toMatchObject({ error: 'boom', message: null })

    await updateWebhookStatus('log-1', 'PROCESSED')
    expect(Object.fromEntries(row)).toMatchObject({ error: null, message: null })
    expect(updateSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        select: { id: true }
      })
    )
  })

  it('selects only id on webhookLog.create to avoid returning large payloads', async () => {
    const created = await logWebhookRequest({
      provider: 'garmin',
      eventType: 'PUSH',
      payload: { huge: 'blob' }
    })

    expect(created).toEqual({ id: 'log-created' })
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        select: { id: true }
      })
    )
  })
})

describe('finishQueuedWebhook', () => {
  it.each([
    ['QUEUED', 'FAILED'],
    ['PROCESSED', 'PROCESSED'],
    ['PENDING', 'PENDING']
  ])('turns a %s row into %s', async (before, after) => {
    row.clear()
    row.set('status', before)
    await finishQueuedWebhook('log-1', 'FAILED', 'The job was lost repeatedly')
    expect(row.get('status')).toBe(after)
  })
})
