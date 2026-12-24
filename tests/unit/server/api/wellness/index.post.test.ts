import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../../server/utils/db'
import { requireAuth } from '../../../../../server/utils/auth-guard'
import { wellnessRepository } from '../../../../../server/utils/repositories/wellnessRepository'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.statusMessage), { statusCode: err.statusCode })
)

vi.mock('../../../../../server/utils/auth-guard', () => ({ requireAuth: vi.fn() }))
vi.mock('../../../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { upsert: vi.fn() }
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    oAuthApp: { findUnique: vi.fn() },
    bodyMeasurementEntry: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() }
  }
}))

const upload = async (body: any, context: any = {}) =>
  (await import('../../../../../server/api/wellness/index.post')).default({
    body: { date: '2026-03-04', ...body },
    context
  } as any)

const recorded = () =>
  vi
    .mocked(prisma.bodyMeasurementEntry.create)
    .mock.calls.map(([args]: any) => [args.data.metricKey, args.data.value, args.data.source])

describe('POST /api/wellness measurement attribution', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
    vi.mocked(wellnessRepository.upsert).mockResolvedValue({
      record: {
        id: 'wellness-1',
        date: new Date('2026-03-04'),
        weight: 70,
        bodyFat: 18,
        rawJson: { withings: { muscleMass: 54, boneMass: 3 } }
      }
    } as any)
  })

  it.each([
    ['manual', {}, {}],
    ['oauth:app-1', { authType: 'oauth', oauthAppId: 'app-1' }, {}],
    ['healthkit', { authType: 'oauth', oauthAppId: 'app-1' }, { rawJson: { source: 'healthkit' } }]
  ])('records nothing for a sleep-only %s upload', async (_source, context, extra) => {
    vi.mocked(prisma.oAuthApp.findUnique).mockResolvedValue({ isOfficial: true } as any)

    await upload({ sleepHours: 8, ...extra }, context)

    expect(prisma.bodyMeasurementEntry.findFirst).not.toHaveBeenCalled()
    expect(recorded()).toEqual([])
  })

  it('records only the supplied metrics, including zero', async () => {
    await upload({ weight: 71, bodyFat: 0 })

    expect(recorded()).toEqual([
      ['weight', 71, 'manual'],
      ['body_fat_pct', 0, 'manual']
    ])
  })

  it('records rawJson-only body composition from the request', async () => {
    await upload({ rawJson: { muscleMass: 33 } })

    expect(recorded()).toEqual([['muscle_mass_kg', 33, 'manual']])
  })
})

describe('POST /api/wellness weight validation', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
  })

  it.each([0, -70])('rejects weight %s', async (weight) => {
    await expect(upload({ weight })).rejects.toMatchObject({ statusCode: 400 })
    expect(wellnessRepository.upsert).not.toHaveBeenCalled()
  })
})
