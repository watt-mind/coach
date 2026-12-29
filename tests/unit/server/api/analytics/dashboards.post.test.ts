import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  body: vi.fn(),
  findFirst: vi.fn(),
  findUnique: vi.fn(),
  update: vi.fn(async ({ data }: any) => data),
  create: vi.fn(async ({ data }: any) => data)
}))

vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('createError', (options: any) => Object.assign(new Error(options.message), options))
vi.stubGlobal('readBody', mocks.body)

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'user-1' })
}))

const id = '3f0b8f0e-7a52-4a5c-9f55-0d6f3a6f1a11'
const range = { type: 'rolling', value: '30d' }
const scope = { target: 'athlete', targetId: 'athlete-1' }

describe('POST /api/analytics/dashboards', () => {
  let handler: any

  beforeEach(async () => {
    vi.clearAllMocks()
    const client = {
      dashboard: {
        findFirst: mocks.findFirst,
        findUnique: mocks.findUnique,
        update: mocks.update,
        create: mocks.create,
        count: vi.fn().mockResolvedValue(1)
      },
      $queryRaw: vi.fn()
    }
    vi.stubGlobal('prisma', { ...client, $transaction: (run: any) => run(client) })
    mocks.findFirst.mockResolvedValue({
      id,
      layout: [{ _meta: { type: 'dashboard-scope', scope, dateRange: range } }]
    })
    handler = (await import('../../../../../server/api/analytics/dashboards/index.post')).default
  })

  it('creates a new dashboard when the name is already used', async () => {
    mocks.body.mockResolvedValue({ name: 'Main Dashboard', layout: [] })
    await handler({})

    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.create.mock.calls[0]![0].data).toMatchObject({ name: 'Main Dashboard', order: 1 })
  })

  it('returns the original dashboard on a repeated creation without updating its layout', async () => {
    mocks.body.mockResolvedValue({ creationId: id, name: 'Base', layout: [] })
    mocks.findUnique.mockResolvedValueOnce(null)
    const saved = await handler({})
    expect(saved).toMatchObject({ id, ownerId: 'user-1' })
    const changed = { ...saved, name: 'Renamed' }
    mocks.findUnique.mockResolvedValueOnce(changed)
    expect(await handler({})).toEqual(changed)
    expect(mocks.create).toHaveBeenCalledTimes(1)
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('does not return another owner’s dashboard when creation IDs collide', async () => {
    mocks.body.mockResolvedValue({ creationId: id, name: 'Base' })
    mocks.findUnique.mockResolvedValueOnce({ id, ownerId: 'other' })
    await expect(handler({})).rejects.toMatchObject({ statusCode: 409 })
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('keeps the stored scope and date range when they are left out', async () => {
    mocks.body.mockResolvedValue({ id, name: 'Main', layout: [{ instanceId: 'w1' }] })
    await handler({})

    expect(mocks.update.mock.calls[0]![0].data.layout).toEqual([
      { _meta: { type: 'dashboard-scope', scope, dateRange: range } },
      { instanceId: 'w1' }
    ])
  })

  it('keeps the stored charts when only the name is sent', async () => {
    const layout = [{ _meta: { type: 'dashboard-scope', scope, dateRange: range } }, { id: 'w1' }]
    mocks.findFirst.mockResolvedValue({ id, layout })
    mocks.body.mockResolvedValue({ id, name: 'Renamed' })
    await handler({})

    expect(mocks.update.mock.calls[0]![0].data).toMatchObject({ name: 'Renamed', layout })
  })

  it('keeps the stored charts and name when only the date range is sent', async () => {
    const layout = [{ _meta: { type: 'dashboard-scope', scope, dateRange: range } }, { id: 'w1' }]
    mocks.findFirst.mockResolvedValue({ id, layout })
    const dateRange = { type: 'rolling', value: '180d' }
    mocks.body.mockResolvedValue({ id, dateRange })
    await handler({})

    const { data } = mocks.update.mock.calls[0]![0]
    expect(data.name).toBeUndefined()
    expect(data.layout).toEqual([
      { _meta: { type: 'dashboard-scope', scope, dateRange } },
      { id: 'w1' }
    ])
  })

  it('refuses charts made from an older version, and only those', async () => {
    const updatedAt = new Date('2026-12-27T08:00:00.123Z')
    const older = '2026-12-27T07:00:00.000Z'
    mocks.findFirst.mockResolvedValue({ id, layout: [{ id: 'w1' }], updatedAt })

    mocks.body.mockResolvedValue({ id, layout: [], updatedAt: older })
    await expect(handler({})).rejects.toMatchObject({
      statusCode: 409,
      data: { code: 'DASHBOARD_CHANGED' }
    })
    expect(mocks.update).not.toHaveBeenCalled()

    for (const body of [
      { layout: [], updatedAt: updatedAt.toISOString() },
      // A client that knows no versions
      { layout: [] },
      { dateRange: range, updatedAt: older }
    ]) {
      mocks.update.mockClear()
      mocks.body.mockResolvedValue({ id, ...body })
      await handler({})
      expect(mocks.update).toHaveBeenCalledTimes(1)
    }
  })

  it('adds a pinned chart to the charts that are stored', async () => {
    mocks.findFirst.mockResolvedValue({ id, layout: [{ id: 'w1' }] })
    mocks.body.mockResolvedValue({ id, addWidgets: [{ id: 'w2' }] })
    await handler({})

    expect(mocks.update.mock.calls[0]![0].data.layout.slice(1)).toEqual([
      { id: 'w1' },
      { id: 'w2' }
    ])
  })

  it('keeps an edited pin once on retry and allows another instance of the same chart', async () => {
    const edited = { id: 'pmc', instanceId: 'original', name: 'Edited' }
    mocks.findFirst.mockResolvedValue({ id, layout: [edited] })
    const another = { id: 'pmc', instanceId: 'second' }
    mocks.body.mockResolvedValue({ id, addWidgets: [{ ...edited, name: 'Old' }, another] })
    const saved = await handler({})
    expect(saved.layout.slice(1)).toEqual([edited, another])
  })

  it('does not create a dashboard without a name', async () => {
    mocks.body.mockResolvedValue({ layout: [] })

    await expect(handler({})).rejects.toMatchObject({ statusCode: 400 })
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('clears the date range when it is null', async () => {
    mocks.body.mockResolvedValue({ id, name: 'Main', layout: [], dateRange: null })
    await handler({})

    expect(mocks.update.mock.calls[0]![0].data.layout[0]._meta.dateRange).toBeNull()
  })
})
