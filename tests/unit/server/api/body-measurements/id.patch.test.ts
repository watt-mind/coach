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
  prisma: { bodyMeasurementEntry: { findFirst: vi.fn(), update: vi.fn() } }
}))

describe('PATCH /api/body-measurements/:id user-edit marker', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
    vi.mocked(prisma.bodyMeasurementEntry.findFirst).mockResolvedValue({
      id: 'entry-1',
      userId: 'user-1',
      metricKey: 'weight',
      value: 80,
      unit: 'kg',
      recordedAt: new Date('2026-03-01'),
      isDeleted: false,
      customMetrics: { other: 1 }
    } as any)
  })

  it.each([{ value: 79 }, { isDeleted: true }, { recordedAt: '2026-03-02' }])(
    'marks the entry as user-edited for %o',
    async (body) => {
      const handler = (await import('../../../../../server/api/body-measurements/[id].patch'))
        .default
      await handler({ params: { id: 'entry-1' }, body } as any)

      expect(prisma.bodyMeasurementEntry.update).toHaveBeenCalledWith({
        where: { id: 'entry-1' },
        data: expect.objectContaining({
          customMetrics: { other: 1, userEdited: true, previousValues: [80] }
        })
      })
    }
  )

  it.each([
    ['withings', { isDeleted: true }, 1],
    ['withings', { value: 79 }, 1],
    ['withings', { recordedAt: '2026-03-02' }, 0],
    ['manual_measurement', { isDeleted: true }, 0]
  ])('takes a %s reading back from the profile for %o', async (source, body, calls) => {
    const { athleteMetricsService } =
      await import('../../../../../server/utils/athleteMetricsService')
    vi.spyOn(athleteMetricsService, 'withFuelingFollowingWeight').mockImplementation(
      async (_userId, write) => write()
    )
    const release = vi.spyOn(athleteMetricsService, 'releaseSyncedWeight').mockResolvedValue()
    release.mockClear()
    const entry = await prisma.bodyMeasurementEntry.findFirst({})
    vi.mocked(prisma.bodyMeasurementEntry.findFirst).mockResolvedValue({ ...entry!, source })
    const handler = (await import('../../../../../server/api/body-measurements/[id].patch')).default

    await handler({ params: { id: 'entry-1' }, body } as any)

    expect(release).toHaveBeenCalledTimes(calls)
    vi.restoreAllMocks()
  })

  it('keeps the stored kilograms when only a unit is sent', async () => {
    const handler = (await import('../../../../../server/api/body-measurements/[id].patch')).default
    await handler({ params: { id: 'entry-1' }, body: { unit: 'lb' } } as any)

    const { data } = vi.mocked(prisma.bodyMeasurementEntry.update).mock.calls[0]![0]
    expect(data).not.toHaveProperty('value')
  })

  it.each([0, -1])('rejects a new weight of %s', async (value) => {
    const handler = (await import('../../../../../server/api/body-measurements/[id].patch')).default

    await expect(handler({ params: { id: 'entry-1' }, body: { value } } as any)).rejects.toThrow()
    expect(prisma.bodyMeasurementEntry.update).not.toHaveBeenCalled()
  })

  it('answers 404 for an entry that was removed while it was being corrected', async () => {
    vi.mocked(prisma.bodyMeasurementEntry.update).mockRejectedValue(
      Object.assign(new Error('Record not found'), { code: 'P2025' })
    )
    const handler = (await import('../../../../../server/api/body-measurements/[id].patch')).default

    await expect(
      handler({ params: { id: 'entry-1' }, body: { value: 79 } } as any)
    ).rejects.toMatchObject({ statusCode: 404 })
  })

  it('leaves the entry open to syncs when only the notes change', async () => {
    const handler = (await import('../../../../../server/api/body-measurements/[id].patch')).default
    await handler({
      params: { id: 'entry-1' },
      body: { notes: 'After breakfast', value: 80, recordedAt: '2026-03-01' }
    } as any)

    const { data } = vi.mocked(prisma.bodyMeasurementEntry.update).mock.calls[0]![0]
    expect(data).toMatchObject({ notes: 'After breakfast' })
    expect(data).not.toHaveProperty('customMetrics')
  })
})
