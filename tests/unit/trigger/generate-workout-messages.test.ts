import { beforeEach, describe, expect, it, vi } from 'vitest'
import { generateWorkoutMessagesTask } from '../../../trigger/generate-workout-messages'

const { generate, write, requeue, isSyncEnabled } = vi.hoisted(() => ({
  generate: vi.fn(),
  write: vi.fn(),
  requeue: vi.fn(),
  isSyncEnabled: vi.fn()
}))

vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../trigger/queues', () => ({ userReportsQueue: {} }))
vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (definition: any) => definition,
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../server/utils/gemini', () => ({ generateStructuredAnalysis: generate }))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    plannedWorkout: {
      findUnique: vi.fn(async () => ({
        id: 'p1',
        userId: 'u1',
        type: 'Ride',
        durationSec: 3600,
        tss: 55,
        workIntensity: 0.72,
        distanceMeters: 30000,
        structuredWorkout: {
          steps: [{ type: 'Active', durationSeconds: 3600 }],
          messages: ['old']
        },
        user: {}
      }))
    }
  }
}))
vi.mock('../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../server/utils/quotas/run-usage', () => ({ hasRetriedRunUsage: vi.fn() }))
vi.mock('../../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))
vi.mock('../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: vi.fn(async () => null) }
}))
vi.mock('../../../server/utils/canonical-planned-workout-write', () => ({
  writeCanonicalPlannedWorkoutStructure: write
}))
vi.mock('../../../server/utils/planned-workout-manual-structure-edit', () => ({
  requeuePendingPublication: requeue
}))
vi.mock('../../../server/utils/planned-workout-service', () => ({
  isPlannedWorkoutSyncEnabled: isSyncEnabled
}))

const run = () => (generateWorkoutMessagesTask as any).run({ plannedWorkoutId: 'p1', tone: '' })

describe('generate workout messages', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    write.mockResolvedValue({ stale: false })
    isSyncEnabled.mockResolvedValue(true)
  })

  it.each([
    ['no messages', []],
    ['only blank ones', [{ timestamp: 10, text: ' ' }]],
    ['only messages after the end', [{ timestamp: 9000, text: 'Go' }]]
  ])('keeps the stored messages when the model returns %s', async (_name, messages) => {
    generate.mockResolvedValue({ messages })

    await expect(run()).rejects.toThrow('no usable workout messages')
    expect(write).not.toHaveBeenCalled()
  })

  it('saves the usable ones', async () => {
    const usable = { timestamp: 10, text: 'Go' }
    generate.mockResolvedValue({ messages: [usable, { timestamp: 20, text: '' }] })

    await expect(run()).resolves.toEqual({ success: true, count: 1 })
    expect(write.mock.calls[0]![0].structure.messages).toEqual([usable])
  })

  it('writes none of the numbers that it read before the model answered', async () => {
    generate.mockResolvedValue({ messages: [{ timestamp: 10, text: 'Go' }] })

    await run()
    const options = write.mock.calls[0]![0]
    expect(options.messagesOnly).toBe(true)
    expect(options).not.toHaveProperty('extra')
    expect(options).not.toHaveProperty('syncStatus')
  })

  it.each([
    ['PENDING', true, 1],
    ['FAILED', true, 1],
    ['PENDING', false, 0],
    ['SYNCED', true, 0],
    ['LOCAL_ONLY', true, 0]
  ])(
    'queues the new revision of a waiting publication (%s, sync enabled: %s)',
    async (previousSyncStatus, enabled, times) => {
      const saved = { externalId: '101', structureRevision: 6 }
      isSyncEnabled.mockResolvedValue(enabled)
      write.mockResolvedValue({ stale: false, workout: saved, previousSyncStatus })
      generate.mockResolvedValue({ messages: [{ timestamp: 10, text: 'Go' }] })

      await run()
      expect(requeue).toHaveBeenCalledTimes(times)
      if (times) expect(requeue).toHaveBeenCalledWith('u1', 'p1', saved)
    }
  )
})
