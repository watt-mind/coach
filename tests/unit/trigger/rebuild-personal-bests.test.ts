import { expect, it, vi } from 'vitest'

import { pbDetectionService } from '../../../server/utils/services/pbDetectionService'
import { rebuildPersonalBestsTask } from '../../../trigger/rebuild-personal-bests'

vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../trigger/queues', () => ({ userPersonalBestsQueue: {} }))
vi.mock('@trigger.dev/sdk/v3', () => ({ logger: { log: vi.fn() }, task: (config: any) => config }))
const user = vi.hoisted(() => ({
  personalBestsBackfilledAt: null as Date | null,
  runningRecordsV1At: null as Date | null,
  personalBests: [] as Array<{ type: string }>
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: { user: { findUnique: vi.fn(async () => user) } }
}))
vi.mock('../../../server/utils/services/pbDetectionService', () => ({
  pbDetectionService: {
    backfillUserPBs: vi.fn(async () => 5),
    rebuildPBs: vi.fn(async () => true),
    detectPBs: vi.fn(),
    reconcileWorkout: vi.fn(async (_user: string, _workout: string, clearedMarker?: any) => ({
      isRebuilt: true,
      clearedMarker
    })),
    restoreBackfillMarker: vi.fn()
  }
}))

it('checks the copy that replaced a deleted workout after the rebuild', async () => {
  const run = (rebuildPersonalBestsTask as any).run

  await run({ userId: 'user-1', mode: 'rebuild', types: ['RUN_5K'] })
  expect(pbDetectionService.detectPBs).not.toHaveBeenCalled()

  await run({ userId: 'user-1', mode: 'rebuild', types: [], detectWorkoutId: 'copy' })
  expect(pbDetectionService.detectPBs).toHaveBeenCalledExactlyOnceWith('copy')
})

it('puts the backfill marker back only after a rebuild that worked', async () => {
  const run = (rebuildPersonalBestsTask as any).run
  const clearedMarker = { backfilledAt: '2026-01-01', clearedAt: '2026-03-01' }
  const payload = { userId: 'user-1', mode: 'rebuild', types: ['RUN_5K'], clearedMarker }

  vi.mocked(pbDetectionService.rebuildPBs).mockResolvedValueOnce(false)
  await run(payload)
  expect(pbDetectionService.restoreBackfillMarker).not.toHaveBeenCalled()

  await run(payload)
  expect(pbDetectionService.restoreBackfillMarker).toHaveBeenCalledExactlyOnceWith(
    'user-1',
    clearedMarker
  )

  const reconcile = { ...payload, mode: 'reconcile', reconcileWorkoutId: 'primary' }
  vi.mocked(pbDetectionService.reconcileWorkout).mockResolvedValueOnce({ isRebuilt: false })
  await run(reconcile)
  expect(pbDetectionService.restoreBackfillMarker).toHaveBeenCalledOnce()
  await run(reconcile)
  expect(pbDetectionService.restoreBackfillMarker).toHaveBeenCalledTimes(2)
})

it('skips a queued backfill when the marker is back (CW-1458)', async () => {
  const run = (rebuildPersonalBestsTask as any).run

  user.personalBestsBackfilledAt = new Date('2026-01-01')
  await run({ userId: 'user-1', mode: 'backfill' })
  expect(pbDetectionService.backfillUserPBs).not.toHaveBeenCalled()

  user.personalBestsBackfilledAt = null
  await run({ userId: 'user-1', mode: 'backfill' })
  expect(pbDetectionService.backfillUserPBs).toHaveBeenCalledExactlyOnceWith('user-1')
})

it('runs a backfill for running records of the older calculation, once (CW-1511)', async () => {
  const run = (rebuildPersonalBestsTask as any).run
  vi.mocked(pbDetectionService.backfillUserPBs).mockClear()
  const backfilledAt = new Date('2026-01-01')
  Object.assign(user, { personalBestsBackfilledAt: backfilledAt, runningRecordsV1At: null })

  user.personalBests = [{ type: 'POWER_5S' }]
  await run({ userId: 'user-1', mode: 'backfill' })
  expect(pbDetectionService.backfillUserPBs).not.toHaveBeenCalled()

  user.personalBests = [{ type: 'RUN_5K' }]
  await run({ userId: 'user-1', mode: 'backfill' })
  expect(pbDetectionService.backfillUserPBs).toHaveBeenCalledOnce()

  user.runningRecordsV1At = backfilledAt
  await run({ userId: 'user-1', mode: 'backfill' })
  expect(pbDetectionService.backfillUserPBs).toHaveBeenCalledOnce()
})
