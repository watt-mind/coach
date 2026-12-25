import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  finishQueuedWebhook,
  logWebhookRequest,
  updateWebhookStatus,
  WEBHOOK_PENDING_SIGNAL
} from '../../../../server/utils/webhook-logger'
import { buildWebhookJob } from '../../../../cli/worker/start'

const { row, publishRealtimeSignal, createLog } = vi.hoisted(() => ({
  row: new Map<string, unknown>(),
  publishRealtimeSignal: vi.fn().mockResolvedValue(undefined),
  createLog: vi.fn()
}))

vi.mock('../../../../server/utils/realtime-bus', () => ({
  publishRealtimeSignal
}))

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    webhookLog: {
      create: createLog,
      // Like Prisma, a field left undefined keeps its stored value.
      update: async ({ data }: any) => {
        for (const [key, value] of Object.entries(data)) {
          if (value !== undefined) row.set(key, value)
        }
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

describe('logWebhookRequest wake-up signal', () => {
  beforeEach(() => {
    publishRealtimeSignal.mockClear()
    createLog.mockReset().mockImplementation(async ({ data }: any) => ({ id: 'log-1', ...data }))
  })

  it('publishes a webhook_pending signal when inserting a PENDING webhook', async () => {
    await logWebhookRequest({ provider: 'strava', eventType: 'activity:create', payload: {} })
    expect(publishRealtimeSignal).toHaveBeenCalledExactlyOnceWith(WEBHOOK_PENDING_SIGNAL)
  })

  it('does not publish a wake-up signal for QUEUED or resend webhook logs', async () => {
    await logWebhookRequest({ provider: 'strava', status: 'QUEUED', payload: {} })
    await logWebhookRequest({ provider: 'resend', payload: {} })
    expect(publishRealtimeSignal).not.toHaveBeenCalled()
  })
})
