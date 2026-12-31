import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  WORKER_MONITORING_THRESHOLDS,
  getLastWebhookActivity,
  summarizeChatRecoveryEvents,
  workerMonitoringHttpStatus
} from '../../../../server/utils/worker-monitoring'

const findFirst = vi.hoisted(() => vi.fn())
vi.mock('../../../../server/utils/db', () => ({ prisma: { webhookLog: { findFirst } } }))

describe('last webhook activity', () => {
  beforeEach(() => findFirst.mockReset())

  it('is when a webhook was last processed, not when an unprocessed one arrived', async () => {
    const processedAt = new Date('2026-03-10T08:00:00.000Z')
    findFirst.mockResolvedValue({ processedAt })

    expect(await getLastWebhookActivity()).toEqual(processedAt)
    expect(findFirst).toHaveBeenCalledTimes(1)
    expect(findFirst.mock.calls[0]![0]).toMatchObject({
      where: { processedAt: { not: null } },
      orderBy: { processedAt: 'desc' }
    })
  })

  it('is the newest arrival while nothing was processed yet', async () => {
    const createdAt = new Date('2026-03-10T09:00:00.000Z')
    findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ createdAt })

    expect(await getLastWebhookActivity()).toEqual(createdAt)
  })

  it('is empty without webhooks', async () => {
    findFirst.mockResolvedValue(null)

    expect(await getLastWebhookActivity()).toBeNull()
  })
})

describe('worker monitoring', () => {
  it('maps critical status to HTTP 503', () => {
    expect(workerMonitoringHttpStatus('critical')).toBe(503)
  })

  it('maps ok and degraded status to HTTP 200', () => {
    expect(workerMonitoringHttpStatus('ok')).toBe(200)
    expect(workerMonitoringHttpStatus('degraded')).toBe(200)
  })

  it('uses practical queue and redis thresholds', () => {
    expect(WORKER_MONITORING_THRESHOLDS.webhookWaitingCritical).toBeGreaterThan(
      WORKER_MONITORING_THRESHOLDS.webhookWaitingDegraded
    )
    expect(WORKER_MONITORING_THRESHOLDS.redisMemoryPercentCritical).toBeGreaterThan(
      WORKER_MONITORING_THRESHOLDS.redisMemoryPercentDegraded
    )
  })

  it('reports heartbeat and exhaustion rates by deployment', () => {
    const snapshot = summarizeChatRecoveryEvents(100, [
      {
        data: {
          recoveryReason: 'heartbeat_timeout',
          reason: 'turn_requeued_for_recovery',
          deploymentId: 'deploy-a'
        }
      },
      {
        data: {
          recoveryReason: 'heartbeat_timeout',
          reason: 'recovery_attempts_exhausted',
          deploymentId: 'deploy-a'
        }
      },
      { data: { reason: 'slow_response' } }
    ])

    expect(snapshot).toMatchObject({
      totalTurns: 100,
      heartbeatTimeouts: 2,
      heartbeatTimeoutRate: 2,
      recoveryExhaustions: 1,
      recoveryExhaustionRate: 1,
      byDeployment: {
        'deploy-a': { heartbeatTimeouts: 2, recoveryExhaustions: 1 }
      }
    })
  })
})
