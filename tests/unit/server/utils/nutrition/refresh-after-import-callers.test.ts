import { expect, it, vi } from 'vitest'
import { refreshFuelingAfterImport } from '../../../../../server/utils/nutrition/refresh-stored-fueling'
import { IntervalsService } from '../../../../../server/utils/services/intervalsService'
import { ingestFitFile } from '../../../../../trigger/ingest-fit-file'
import { deduplicateWorkoutsTask } from '../../../../../trigger/deduplicate-workouts'

vi.mock('@trigger.dev/sdk/v3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@trigger.dev/sdk/v3')>()),
  task: (config: any) => config
}))
vi.mock('../../../../../trigger/init', () => ({}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    integration: { findUnique: vi.fn(async () => null) },
    fitFile: { findUnique: vi.fn(async () => null) }
  }
}))
vi.mock('../../../../../server/utils/nutrition/refresh-stored-fueling', () => {
  const refreshFuelingAfterImport = vi.fn(async (_userId: string, _action: string) => 'refreshed')
  return {
    refreshFuelingAfterImport,
    refreshStoredFuelingPlans: vi.fn(),
    withFuelingRefresh: (action: string) => (payload: { userId: string }) =>
      refreshFuelingAfterImport(payload.userId, action)
  }
})

it('refreshes the fueling after activity webhooks, FIT files and merged copies (CW-1391)', async () => {
  await IntervalsService.processWebhookEvent('u1', 'CALENDAR_UPDATED', {})
  expect(refreshFuelingAfterImport).not.toHaveBeenCalled()

  await IntervalsService.processWebhookEvent('u1', 'ACTIVITY_UPLOADED', {})
  await IntervalsService.processWebhookEvent('u1', 'ACTIVITY_DELETED', {})
  await (ingestFitFile as any).run({ userId: 'u1', fitFileId: 'f1' })
  await (deduplicateWorkoutsTask as any).run({ userId: 'u1' })

  expect(vi.mocked(refreshFuelingAfterImport).mock.calls.map((call) => call[1])).toEqual([
    'IntervalsWebhook',
    'IntervalsWebhook',
    'IngestFitFile',
    'DeduplicateWorkouts'
  ])
})
