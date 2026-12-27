import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IntervalsService } from '../../../../../server/utils/services/intervalsService'
import { wellnessRepository } from '../../../../../server/utils/repositories/wellnessRepository'
import { fetchIntervalsWellness } from '../../../../../server/utils/intervals'

const state = vi.hoisted(() => ({ timezone: 'UTC' }))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    integration: { findUnique: vi.fn(async () => ({ settings: {} })) },
    user: { findUnique: vi.fn(async () => ({ timezone: state.timezone })) }
  }
}))
vi.mock('../../../../../server/utils/intervals', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/intervals')>()),
  fetchIntervalsWellness: vi.fn()
}))
vi.mock('../../../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: {
    getForUser: vi.fn(async () => []),
    getByDate: vi.fn(async () => null),
    upsert: vi.fn(async (_userId: string, date: Date) => ({
      record: { id: 'w1', date },
      isNew: true,
      isChanged: true
    }))
  }
}))
vi.mock('../../../../../server/utils/services/bodyMeasurementService', () => ({
  bodyMeasurementService: { recordWellnessMetrics: vi.fn() }
}))

const key = (date: Date) => date.toISOString().slice(0, 10)
const storedDays = () => vi.mocked(wellnessRepository.upsert).mock.calls.map((call) => key(call[1]))
const fetchedRanges = () =>
  vi.mocked(fetchIntervalsWellness).mock.calls.map(([, from, to]) => [key(from), key(to)])
const plusDays = (days: number) => new Date(Date.now() + days * 86400000)

// 2026-01-11 is a Sunday, 2026-01-12 a Monday
describe.each([
  ['America/Los_Angeles', 'Sunday 00:30', '2026-01-11T08:30:00Z', '2026-01-11'],
  ['America/Los_Angeles', 'Sunday 23:30', '2026-01-12T07:30:00Z', '2026-01-11'],
  ['America/Los_Angeles', 'Monday 10:00', '2026-01-12T18:00:00Z', '2026-01-12'],
  ['UTC', 'Sunday 23:30', '2026-01-11T23:30:00Z', '2026-01-11'],
  ['UTC', 'Monday 00:30', '2026-01-12T00:30:00Z', '2026-01-12'],
  ['Pacific/Auckland', 'Sunday 23:30', '2026-01-11T10:30:00Z', '2026-01-11'],
  ['Pacific/Auckland', 'Monday 00:30', '2026-01-11T11:30:00Z', '2026-01-12'],
  ['Pacific/Auckland', 'Monday 18:00', '2026-01-12T05:00:00Z', '2026-01-12']
])('Intervals.icu wellness days in %s, %s (CW-1244)', (timezone, _label, now, today) => {
  const day = (offset: number) => key(new Date(Date.parse(today) + offset * 86400000))
  const records = [-1, 0, 1].map((offset) => ({ id: day(offset), restingHR: 50, ctl: 40, atl: 45 }))

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) })
    state.timezone = timezone
    vi.mocked(fetchIntervalsWellness).mockResolvedValue(records as any)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it.each(['wellness', 'fitness'] as const)(
    'stores %s webhook records up to the local today',
    async (mode) => {
      await IntervalsService.ingestWebhookWellnessRecords('user-1', records, { mode })
      expect(storedDays()).toEqual([day(-1), today])
    }
  )

  it.each([
    ['30 days ahead', 30],
    ['now', 0]
  ])('syncs up to the local today when the range ends %s', async (_name, ahead) => {
    await IntervalsService.syncWellness('user-1', plusDays(-3), plusDays(ahead))
    expect(fetchedRanges()).toEqual([[day(-3), today]])
    expect(storedDays()).toEqual([day(-1), today])
  })

  it('reads date-only bounds as those days', async () => {
    await IntervalsService.syncWellness('user-1', new Date(today), new Date(today))
    expect(fetchedRanges()).toEqual([[today, today]])
  })

  it('splits a long range without a gap or an overlap', async () => {
    await IntervalsService.syncWellness('user-1', new Date(day(-400)), plusDays(0))
    expect(fetchedRanges()).toEqual([
      [day(-400), day(-366)],
      [day(-365), today]
    ])
  })
})

it('counts days with new values, not only new days (CW-1349)', async () => {
  const days = ['2026-01-10', '2026-01-11', '2026-01-12']
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-12T12:00:00Z') })
  state.timezone = 'UTC'
  vi.mocked(fetchIntervalsWellness).mockResolvedValue(days.map((id) => ({ id })) as any)
  vi.mocked(wellnessRepository.upsert).mockImplementation(
    async (_userId, date) =>
      ({ record: { id: 'w', date }, isNew: false, isChanged: key(date) === days[2] }) as any
  )

  expect(await IntervalsService.syncWellness('user-1', plusDays(-2), plusDays(0))).toBe(1)
  vi.useRealTimers()
})

it('avoids loading readiness history during an HRV-only sync', async () => {
  vi.clearAllMocks()
  vi.mocked(fetchIntervalsWellness).mockResolvedValue([{ id: '2026-01-11', hrv: 61 }] as any)
  await IntervalsService.syncWellness('user-1', new Date('2026-01-11'), new Date('2026-01-11'))
  expect(wellnessRepository.getForUser).not.toHaveBeenCalled()
  expect(storedDays()).toEqual(['2026-01-11'])
})
