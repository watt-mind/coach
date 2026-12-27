import { beforeEach, describe, expect, it, vi } from 'vitest'

const { create, readBody } = vi.hoisted(() => ({ create: vi.fn(), readBody: vi.fn() }))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.stubGlobal('defineEventHandler', (handler: any) => handler)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('readBody', readBody)
vi.stubGlobal('createError', (error: any) => Object.assign(new Error(error.statusMessage), error))
vi.stubGlobal('prisma', { widget: { create } })

const config = { source: 'workouts', metrics: [{ field: 'tss', aggregation: 'sum' }], type: 'bar' }
const save = async (body: any) => {
  readBody.mockResolvedValue(body)
  const { default: handler } =
    await import('../../../../../server/api/analytics/widgets/index.post')
  return (handler as any)({})
}

describe('POST /api/analytics/widgets', () => {
  beforeEach(() => create.mockReset().mockResolvedValue({ id: 'widget-1' }))

  it('stores a chart as it comes', async () => {
    await save({ name: ' Load ', config })
    expect(create.mock.calls[0]![0].data).toMatchObject({ name: 'Load', config })
  })

  it.each([
    [{ ...config, metrics: [] }],
    [{ ...config, metrics: [{ aggregation: 'sum' }] }],
    [{ ...config, source: undefined }]
  ])('refuses a chart that cannot be drawn', async (broken) => {
    await expect(save({ name: 'Load', config: broken })).rejects.toMatchObject({ statusCode: 400 })
    expect(create).not.toHaveBeenCalled()
  })
})
