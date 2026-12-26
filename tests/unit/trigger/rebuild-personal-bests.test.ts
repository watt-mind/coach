import { expect, it, vi } from 'vitest'

import { pbDetectionService } from '../../../server/utils/services/pbDetectionService'
import { rebuildPersonalBestsTask } from '../../../trigger/rebuild-personal-bests'

vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../trigger/queues', () => ({ userPersonalBestsQueue: {} }))
vi.mock('@trigger.dev/sdk/v3', () => ({ logger: { log: vi.fn() }, task: (config: any) => config }))
vi.mock('../../../server/utils/services/pbDetectionService', () => ({
  pbDetectionService: { rebuildPBs: vi.fn(async () => true), detectPBs: vi.fn() }
}))

it('checks the copy that replaced a deleted workout after the rebuild', async () => {
  const run = (rebuildPersonalBestsTask as any).run

  await run({ userId: 'user-1', mode: 'rebuild', types: ['RUN_5K'] })
  expect(pbDetectionService.detectPBs).not.toHaveBeenCalled()

  await run({ userId: 'user-1', mode: 'rebuild', types: [], detectWorkoutId: 'copy' })
  expect(pbDetectionService.detectPBs).toHaveBeenCalledExactlyOnceWith('copy')
})
