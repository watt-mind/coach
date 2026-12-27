import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IntervalsService } from '../../../../../server/utils/services/intervalsService'
import { wellnessRepository } from '../../../../../server/utils/repositories/wellnessRepository'
import { athleteMetricsService } from '../../../../../server/utils/athleteMetricsService'
import { bodyMeasurementService } from '../../../../../server/utils/services/bodyMeasurementService'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    integration: { findUnique: vi.fn(async () => ({ settings: {} })) },
    user: { findUnique: vi.fn(async () => ({ timezone: 'UTC' })) }
  }
}))
vi.mock('../../../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: {
    getForUser: vi.fn(async () => []),
    getByDate: vi.fn(),
    advanceRevision: vi.fn(async () => true),
    upsert: vi.fn(async () => ({
      record: { id: 'w1', date: new Date('2026-12-23') },
      isNew: false
    }))
  }
}))
vi.mock('../../../../../server/utils/services/bodyMeasurementService', () => ({
  bodyMeasurementService: { recordWellnessMetrics: vi.fn() }
}))

vi.mock('../../../../../server/utils/athleteMetricsService', () => ({
  athleteMetricsService: { updateMetrics: vi.fn() }
}))

const imported = {
  id: '2026-12-23',
  restingHR: 50,
  sportInfo: [{ type: 'Ride', eftp: 250 }],
  updated: '2026-12-23T08:00:00Z'
}
const ingest = (record: any) =>
  IntervalsService.ingestWebhookWellnessRecords('user-1', [record], { mode: 'wellness' })

describe('Intervals.icu wellness webhook (CW-1188)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(wellnessRepository.getByDate).mockResolvedValue({ rawJson: imported } as any)
  })

  it('keeps the wellness revision when only fitness load arrives', async () => {
    await IntervalsService.ingestWebhookWellnessRecords('user-1', [{ ...imported, ctl: 45 }], {
      mode: 'fitness'
    })
    const [, , create, update] = vi.mocked(wellnessRepository.upsert).mock.calls[0]!
    for (const patch of [create, update]) {
      expect(patch.ctl).toBe(45)
      expect(patch.rawJson).not.toHaveProperty('updated')
    }
  })

  it('does not import a day again when only its nutrition changed', async () => {
    await ingest({
      ...imported,
      sportInfo: [{ eftp: 250, type: 'Ride' }],
      mood: null,
      kcalConsumed: 2100,
      carbohydrates: 250,
      updated: '2026-12-23T12:00:00Z'
    })
    expect(wellnessRepository.upsert).not.toHaveBeenCalled()
  })

  it('compares a nutrition change again when the day changed in the meantime', async () => {
    vi.mocked(wellnessRepository.getByDate)
      .mockResolvedValueOnce({ rawJson: imported } as any)
      .mockResolvedValue({ rawJson: { ...imported, restingHR: 40 } } as any)
    vi.mocked(wellnessRepository.advanceRevision).mockResolvedValueOnce(false)

    await ingest({ ...imported, kcalConsumed: 2100, updated: '2026-12-23T12:00:00Z' })

    expect(wellnessRepository.advanceRevision).toHaveBeenCalledTimes(1)
    expect(wellnessRepository.upsert).toHaveBeenCalledTimes(1)
  })

  it('applies only the newest recent weight of the records, once', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T12:00:00Z') })
    await IntervalsService.ingestWebhookWellnessRecords('user-1', [
      { id: '2026-12-24', weight: 71 },
      { id: '2026-12-23', weight: 70 }
    ])
    vi.useRealTimers()

    expect(athleteMetricsService.updateMetrics).toHaveBeenCalledTimes(1)
    expect(athleteMetricsService.updateMetrics).toHaveBeenCalledWith(
      'user-1',
      { weight: 71, date: new Date('2026-12-24T00:00:00Z') },
      { weightUpdateSource: 'sync' }
    )
    expect(bodyMeasurementService.recordWellnessMetrics).toHaveBeenCalledTimes(2)
  })

  it('applies the later of two weights of one day', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T12:00:00Z') })
    await IntervalsService.ingestWebhookWellnessRecords('user-1', [
      { id: '2026-12-24', weight: 70 },
      { id: '2026-12-24', weight: 72 }
    ])
    vi.useRealTimers()

    expect(athleteMetricsService.updateMetrics).toHaveBeenCalledExactlyOnceWith(
      'user-1',
      { weight: 72, date: new Date('2026-12-24T00:00:00Z') },
      { weightUpdateSource: 'sync' }
    )
  })

  it.each([
    [undefined, 0],
    [71, 0],
    // The days before the record, and the stored days of the records themselves.
    [9, 2]
  ])('reads the history of a readiness of %s only when it is unclear', async (readiness, reads) => {
    vi.mocked(wellnessRepository.getForUser).mockResolvedValue([
      { date: new Date('2026-12-22'), rawJson: { readiness: 71 } }
    ] as any)
    await ingest({ ...imported, restingHR: 48, readiness })
    expect(wellnessRepository.getForUser).toHaveBeenCalledTimes(reads)
    const [, , saved] = vi.mocked(wellnessRepository.upsert).mock.calls[0]!
    expect(saved.readiness).toBe(readiness ? Math.round(readiness / 10) : null)
  })

  it.each([
    ['another value changed', { ...imported, kcalConsumed: 2100, restingHR: 48 }],
    ['a value was removed', { ...imported, restingHR: null }]
  ])('imports the day when %s', async (_name, record) => {
    await ingest(record)
    expect(wellnessRepository.upsert).toHaveBeenCalledTimes(1)
  })
})

it('does not reapply a rejected weight revision to the profile', async () => {
  vi.clearAllMocks()
  vi.mocked(wellnessRepository.upsert).mockResolvedValueOnce({
    record: { id: 'w' },
    stale: true
  } as any)
  await ingest({ ...imported, weight: 70 })
  expect(bodyMeasurementService.recordWellnessMetrics).not.toHaveBeenCalled()
})
