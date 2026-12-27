import { beforeEach, expect, it, vi } from 'vitest'
import { ingestUltrahumanTask } from '../../../trigger/ingest-ultrahuman'

const mocks = vi.hoisted(() => ({ update: vi.fn(), fetch: vi.fn() }))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../trigger/queues', () => ({ userIngestionQueue: {} }))
vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (definition: any) => definition,
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    integration: {
      findUnique: async () => ({ id: 'i', settings: { autoSync: false } }),
      update: mocks.update
    },
    user: { findUnique: async () => ({ timezone: 'UTC' }) }
  }
}))
vi.mock('../../../server/utils/ultrahuman', () => ({
  fetchUltrahumanDaily: mocks.fetch,
  normalizeUltrahumanWellness: () => null
}))

const payload = { userId: 'u', startDate: '2026-11-10', endDate: '2026-11-10' }
const run = (extra: object) => (ingestUltrahumanTask as any).run({ ...payload, ...extra })

beforeEach(() => vi.clearAllMocks())

it('imports nothing for a queued poll once automatic sync is off', async () => {
  await run({ automatic: true })

  expect(mocks.fetch).not.toHaveBeenCalled()
  expect(mocks.update).not.toHaveBeenCalled()
})

it('still imports when the athlete asks', async () => {
  await run({})

  expect(mocks.fetch).toHaveBeenCalled()
})
