import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../../server/utils/db'
import { requireAuth } from '../../../../../server/utils/auth-guard'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params?.[name])
vi.stubGlobal('readValidatedBody', async (event: any, parse: any) => parse(event.body))
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.statusMessage), { statusCode: err.statusCode })
)

vi.mock('../../../../../server/utils/auth-guard', () => ({ requireAuth: vi.fn() }))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    bodyMeasurementEntry: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    $transaction: vi.fn(),
    $queryRaw: vi.fn()
  }
}))

const post = async (body: any) =>
  (await import('../../../../../server/api/body-measurements/index.post')).default({
    body
  } as any)
const patch = async (body: any) =>
  (await import('../../../../../server/api/body-measurements/[id].patch')).default({
    params: { id: 'entry-1' },
    body
  } as any)

describe('body measurement units', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
    vi.mocked(prisma.bodyMeasurementEntry.findFirst).mockResolvedValue({
      id: 'entry-1',
      userId: 'user-1',
      metricKey: 'weight',
      value: 80,
      unit: 'kg'
    } as any)
  })

  const base = { recordedAt: '2026-03-04', metricKey: 'weight', value: 180 }

  it.each(['cm', 'in', 'pct', 'stone'])('rejects weight in %s on POST and PATCH', async (unit) => {
    await expect(post({ ...base, unit })).rejects.toMatchObject({ statusCode: 400 })
    await expect(patch({ unit })).rejects.toMatchObject({ statusCode: 400 })
    expect(prisma.bodyMeasurementEntry.create).not.toHaveBeenCalled()
    expect(prisma.bodyMeasurementEntry.update).not.toHaveBeenCalled()
  })

  it('converts pounds to kilograms on POST and PATCH', async () => {
    await post({ ...base, unit: 'lb' })
    await patch({ value: 180, unit: 'lbs' })
    const expected = expect.objectContaining({ value: 81.65, unit: 'kg' })
    expect(prisma.bodyMeasurementEntry.create).toHaveBeenCalledWith({ data: expected })
    expect(prisma.bodyMeasurementEntry.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expected })
    )
  })

  it('keeps length units for custom metrics', async () => {
    await post({ ...base, metricKey: 'waist', unit: 'cm' })
    expect(prisma.bodyMeasurementEntry.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ value: 180, unit: 'cm' })
    })
  })

  it('saves an entry that is sent again only once', async () => {
    vi.mocked(prisma.$transaction).mockImplementation((run: any) => run(prisma))
    vi.mocked(prisma.bodyMeasurementEntry.findFirst).mockResolvedValueOnce(null)
    const entry = { ...base, metricKey: 'waist', unit: 'cm', entryId: 'entry-a' }
    await post(entry)
    await post(entry)

    expect(prisma.bodyMeasurementEntry.create).toHaveBeenCalledOnce()
    expect(prisma.bodyMeasurementEntry.update).toHaveBeenCalledOnce()
    expect(prisma.bodyMeasurementEntry.findFirst).toHaveBeenLastCalledWith({
      where: expect.objectContaining({ sourceRefType: 'manual_entry', sourceRefId: 'entry-a' })
    })
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2)
  })
})
