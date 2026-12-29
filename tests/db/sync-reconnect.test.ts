import { afterEach, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { ingestGarminTask } from '../../trigger/ingest-garmin'
import { ingestPolarTask } from '../../trigger/ingest-polar'
import { ingestStravaTask } from '../../trigger/ingest-strava'
import { ingestLiftosaurTask } from '../../trigger/ingest-liftosaur'
import { ingestHevyTask } from '../../trigger/ingest-hevy'
import { ingestWahooTask } from '../../trigger/ingest-wahoo'
import { ingestRouvyTask } from '../../trigger/ingest-rouvy'
import { ingestIntervalsTask } from '../../trigger/ingest-intervals'
import { ingestWhoopTask } from '../../trigger/ingest-whoop'
import { ingestOuraTask } from '../../trigger/ingest-oura'
import { ingestWithingsTask } from '../../trigger/ingest-withings'
import { ingestUltrahumanTask } from '../../trigger/ingest-ultrahuman'
import { ingestYazioTask } from '../../trigger/ingest-yazio'
vi.mock('../../trigger/init', () => ({}))
vi.mock('@trigger.dev/sdk/v3', async (original) => ({
  ...(await original<object>()),
  task: (definition: any) => definition,
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn(), info: vi.fn() }
}))
vi.mock('../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn(async () => ({ id: 'job' }))
}))
const fetchPage = vi.hoisted(() => vi.fn())
vi.mock('../../server/utils/garmin', async (original) => ({
  ...(await original<object>()),
  fetchGarminActivities: fetchPage,
  refreshGarminIntegrationPermissions: async (integration: any) => integration
}))
vi.mock('../../server/utils/polar', async (original) => ({
  ...(await original<object>()),
  listPolarExercises: fetchPage,
  ensureValidToken: async (integration: any) => integration
}))
vi.mock('../../server/utils/strava', async (original) => ({
  ...(await original<object>()),
  fetchStravaActivities: fetchPage
}))
vi.mock('../../server/utils/liftosaur', async (original) => ({
  ...(await original<object>()),
  fetchAllLiftosaurHistory: fetchPage
}))
vi.mock('../../server/utils/hevy', async (original) => ({
  ...(await original<object>()),
  fetchHevyWorkouts: fetchPage
}))
vi.mock('../../server/utils/wahoo', async (original) => ({
  ...(await original<object>()),
  fetchWahooWorkouts: fetchPage
}))
vi.mock('../../server/utils/rouvy', async (original) => ({
  ...(await original<object>()),
  fetchRouvyActivities: fetchPage
}))
vi.mock('../../server/utils/intervals', async (original) => ({
  ...(await original<object>()),
  fetchIntervalsPlannedWorkouts: fetchPage,
  fetchIntervalsWorkouts: async () => [],
  fetchIntervalsWellness: async () => []
}))
vi.mock('../../server/utils/whoop', async (original) => ({
  ...(await original<object>()),
  fetchWhoopRecovery: fetchPage,
  fetchWhoopWorkouts: async () => ({ workouts: [] })
}))
vi.mock('../../server/utils/oura', async (original) => ({
  ...(await original<object>()),
  fetchOuraWorkouts: fetchPage
}))
vi.mock('../../server/utils/withings', async (original) => ({
  ...(await original<object>()),
  fetchWithingsMeasures: fetchPage,
  fetchWithingsSleep: async () => [],
  fetchWithingsWorkouts: async () => [],
  fetchWithingsActivities: async () => []
}))
vi.mock('../../server/utils/ultrahuman', async (original) => ({
  ...(await original<object>()),
  fetchUltrahumanDaily: fetchPage
}))
vi.mock('../../server/utils/yazio', async (original) => ({
  ...(await original<object>()),
  fetchYazioDailySummary: fetchPage,
  fetchYazioConsumedItems: async () => ({ products: [] })
}))

vi.stubGlobal('fetch', () => {
  throw new Error('Unmocked network request')
})
const providers = [
  { provider: 'garmin', run: (ingestGarminTask as any).run, page: [] },
  { provider: 'polar', run: (ingestPolarTask as any).run, page: [] },
  { provider: 'strava', run: (ingestStravaTask as any).run, page: [] },
  { provider: 'liftosaur', run: (ingestLiftosaurTask as any).run, page: [] },
  { provider: 'hevy', run: (ingestHevyTask as any).run, page: { workouts: [], page_count: 1 } },
  { provider: 'wahoo', run: (ingestWahooTask as any).run, page: { workouts: [], total: 0 } },
  { provider: 'rouvy', run: (ingestRouvyTask as any).run, page: [] },
  { provider: 'intervals', run: (ingestIntervalsTask as any).run, page: [] },
  { provider: 'whoop', run: (ingestWhoopTask as any).run, page: [] },
  { provider: 'oura', run: (ingestOuraTask as any).run, page: [] },
  { provider: 'withings', run: (ingestWithingsTask as any).run, page: [] },
  { provider: 'ultrahuman', run: (ingestUltrahumanTask as any).run, page: null },
  { provider: 'yazio', run: (ingestYazioTask as any).run, page: {} }
]

const userId = 'sync-reconnect'
const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10)
const payload = { userId, startDate: day, endDate: day + 'T23:59:59Z', partOfSyncAll: true }
async function connect(provider: string) {
  return prisma.integration.create({
    data: {
      userId,
      provider,
      accessToken: 'test',
      refreshToken: 'fixture',
      ingestWorkouts: true,
      settings: { ingestWellness: ['withings', 'whoop', 'ultrahuman'].includes(provider) }
    }
  })
}
afterEach(async () => {
  await prisma.user.deleteMany({ where: { id: userId } })
})
it.each(providers)(
  'finishes a $provider sync after disconnect and reconnect',
  async ({ provider, run, page }) => {
    await prisma.user.create({
      data: { id: userId, email: userId + '@example.test', timezone: 'UTC' }
    })
    const integration = await connect(provider)
    const pending = Promise.withResolvers<unknown>()
    fetchPage.mockReset().mockReturnValueOnce(pending.promise).mockResolvedValue(page)
    const syncing = run(payload)
    await vi.waitFor(() => expect(fetchPage).toHaveBeenCalled(), { timeout: 2000 })
    await prisma.integration.delete({ where: { id: integration.id } })
    const replacement = await connect(provider)
    pending.resolve(page)
    await expect(syncing).resolves.toMatchObject({ counts: expect.any(Object) })
    expect(await prisma.integration.findUnique({ where: { id: replacement.id } })).toEqual(
      replacement
    )
  }
)

it.each(providers)('runs $provider twice', async ({ provider, run, page }) => {
  await prisma.user.create({
    data: { id: userId, email: userId + '@example.test', timezone: 'UTC' }
  })
  const integration = await connect(provider)
  const pending = Promise.withResolvers<unknown>()
  fetchPage.mockReset().mockReturnValueOnce(pending.promise).mockResolvedValue(page)
  const syncing = run(payload)
  await vi.waitFor(() => expect(fetchPage).toHaveBeenCalled(), { timeout: 2000 })
  const other = await run(payload)
  pending.resolve(page)
  await expect(syncing).resolves.toMatchObject({ success: true })
  expect(other).toMatchObject({ success: true })
  expect(await prisma.integration.findUnique({ where: { id: integration.id } })).toMatchObject({
    syncStatus: 'SUCCESS'
  })
})
