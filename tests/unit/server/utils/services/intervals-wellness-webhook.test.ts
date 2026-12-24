import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IntervalsService } from '../../../../../server/utils/services/intervalsService'
import { wellnessRepository } from '../../../../../server/utils/repositories/wellnessRepository'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    integration: { findUnique: vi.fn(async () => ({ settings: {} })) },
    user: { findUnique: vi.fn(async () => ({ timezone: 'UTC' })) }
  }
}))
vi.mock('../../../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: {
    getByDate: vi.fn(),
    upsert: vi.fn(async () => ({
      record: { id: 'w1', date: new Date('2026-12-23') },
      isNew: false
    }))
  }
}))
vi.mock('../../../../../server/utils/services/bodyMeasurementService', () => ({
  bodyMeasurementService: { recordWellnessMetrics: vi.fn() }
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

  it.each([
    ['another value changed', { ...imported, kcalConsumed: 2100, restingHR: 48 }],
    ['a value was removed', { ...imported, restingHR: null }]
  ])('imports the day when %s', async (_name, record) => {
    await ingest(record)
    expect(wellnessRepository.upsert).toHaveBeenCalledTimes(1)
  })
})
