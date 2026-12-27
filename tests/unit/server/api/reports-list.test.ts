import { it, expect, vi } from 'vitest'

const findMany = vi.fn(async (_options: any): Promise<any[]> => [])
const readZones = vi.fn()
vi.stubGlobal('prisma', {
  report: { findMany },
  llmUsage: { findMany: async () => [] },
  $queryRaw: readZones
})
vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getQuery', (query: unknown) => query)
vi.stubGlobal('createError', (err: unknown) => err)
vi.mock('../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'owner' })
}))
async function list(query: object) {
  const { default: handler } = await import('../../../../server/api/reports/index.get')
  await (handler as any)(query)
  return findMany.mock.calls.at(-1)![0]
}
it.each(['bad', '3x', '-1', '1.5', '0', '101', '1e1'])(
  'rejects invalid limits %s',
  async (limit) => {
    await expect(list({ limit })).rejects.toMatchObject({ statusCode: 400 })
  }
)
it('pages summaries in stable order while keeping the athlete profile body', async () => {
  const options = await list({})
  expect(options.take).toBe(20)
  expect(options.select.analysisJson).toBeFalsy()
  expect(await list({ limit: '100', offset: '20' })).toMatchObject({
    where: { userId: 'owner' },
    take: 100,
    skip: 20,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
  })
  expect((await list({ type: 'ATHLETE_PROFILE', limit: '1' })).select.analysisJson).toBe(true)
})
it('gives the days of the zone stored with a report (CW-1508)', async () => {
  const period = {
    type: 'CUSTOM',
    dateRangeStart: new Date('2025-12-31T11:00:00Z'),
    dateRangeEnd: new Date('2026-01-01T10:59:59.999Z'),
    nutrition: []
  }
  findMany.mockResolvedValueOnce([
    { id: 'new', ...period },
    { id: 'old', ...period }
  ])
  readZones.mockResolvedValueOnce([
    { id: 'new', timezone: 'Pacific/Auckland' },
    { id: 'old', timezone: null }
  ])
  const { default: handler } = await import('../../../../server/api/reports/index.get')
  const [stored, older] = await (handler as any)({})
  const day = new Date('2026-01-01T00:00:00Z')
  expect(stored).toMatchObject({ coveredFrom: day, coveredTo: day })
  expect(older).not.toHaveProperty('coveredFrom')
})
