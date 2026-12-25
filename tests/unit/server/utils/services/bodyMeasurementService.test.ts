import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../../server/utils/db'
import {
  bodyMeasurementService,
  extractWellnessBodyMeasurements
} from '../../../../../server/utils/services/bodyMeasurementService'

describe('extractWellnessBodyMeasurements', () => {
  it('extracts standard wellness metrics from explicit columns', () => {
    const measurements = extractWellnessBodyMeasurements({
      id: 'wellness-1',
      date: new Date('2026-03-04T00:00:00Z'),
      weight: 68.4,
      bodyFat: 17.3
    })

    expect(measurements).toEqual([
      { metricKey: 'weight', value: 68.4, unit: 'kg' },
      { metricKey: 'body_fat_pct', value: 17.3, unit: 'pct' }
    ])
  })

  it('extracts Intervals-style muscle mass fields from rawJson', () => {
    const measurements = extractWellnessBodyMeasurements({
      id: 'wellness-2',
      date: new Date('2026-03-04T00:00:00Z'),
      rawJson: {
        MuscleMass: 33.4,
        bodyFat: 17
      }
    })

    expect(measurements).toContainEqual({
      metricKey: 'muscle_mass_kg',
      value: 33.4,
      unit: 'kg'
    })
    expect(measurements).toContainEqual({
      metricKey: 'body_fat_pct',
      value: 17,
      unit: 'pct'
    })
  })

  it('extracts Withings body composition metrics from nested rawJson', () => {
    const measurements = extractWellnessBodyMeasurements({
      id: 'wellness-3',
      date: new Date('2026-03-04T00:00:00Z'),
      rawJson: {
        withings: {
          fatRatio: 18.2,
          muscleMass: 54.7,
          boneMass: 3.1
        }
      }
    })

    expect(measurements).toEqual([
      { metricKey: 'body_fat_pct', value: 18.2, unit: 'pct' },
      { metricKey: 'muscle_mass_kg', value: 54.7, unit: 'kg' },
      { metricKey: 'bone_mass_kg', value: 3.1, unit: 'kg' }
    ])
  })
})

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    bodyMeasurementEntry: {
      updateMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn()
    }
  }
}))

describe('recordWellnessMetrics explicit clears', () => {
  beforeEach(() => vi.resetAllMocks())

  it('retires both linked metrics across sources and suppresses stale raw body fat while retaining muscle', async () => {
    await bodyMeasurementService.recordWellnessMetrics(
      'user-1',
      {
        id: 'wellness-1',
        date: new Date('2026-03-04'),
        weight: null,
        bodyFat: null,
        rawJson: { withings: { fatRatio: 18, muscleMass: 54 } }
      },
      'manual_edit',
      ['weight', 'body_fat_pct']
    )
    expect(prisma.bodyMeasurementEntry.updateMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        sourceRefType: 'wellness',
        sourceRefId: 'wellness-1',
        metricKey: { in: ['weight', 'body_fat_pct'] },
        isDeleted: false
      },
      data: { isDeleted: true }
    })
    expect(prisma.bodyMeasurementEntry.create).toHaveBeenCalledTimes(1)
    expect(prisma.bodyMeasurementEntry.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ metricKey: 'muscle_mass_kg', value: 54 })
    })
  })

  it('preserves raw fallback for callers without explicit clear instructions', async () => {
    await bodyMeasurementService.recordWellnessMetrics(
      'user-1',
      {
        id: 'wellness-1',
        date: new Date('2026-03-04'),
        bodyFat: null,
        rawJson: { fatRatio: 18 }
      },
      'withings'
    )
    expect(prisma.bodyMeasurementEntry.updateMany).not.toHaveBeenCalled()
    expect(prisma.bodyMeasurementEntry.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ metricKey: 'body_fat_pct', value: 18 })
    })
  })
})

describe('weight units', () => {
  beforeEach(() => vi.resetAllMocks())

  const input = {
    userId: 'user-1',
    recordedAt: new Date('2026-03-04'),
    metricKey: 'weight',
    value: 180,
    source: 'manual_measurement'
  }

  it('refuses to persist a non-mass weight', async () => {
    await expect(bodyMeasurementService.recordEntry({ ...input, unit: 'cm' })).rejects.toThrow(
      'Unsupported unit for weight'
    )
    expect(prisma.bodyMeasurementEntry.create).not.toHaveBeenCalled()
  })

  it('stores pounds as kilograms', async () => {
    await bodyMeasurementService.recordEntry({ ...input, unit: 'lb' })
    expect(prisma.bodyMeasurementEntry.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ value: 81.65, unit: 'kg' })
    })
  })
})

describe('provider writes over user-edited entries', () => {
  beforeEach(() => vi.resetAllMocks())

  const input = {
    userId: 'user-1',
    recordedAt: new Date('2026-03-04'),
    metricKey: 'weight',
    value: 82,
    unit: 'kg',
    source: 'withings',
    sourceRefType: 'wellness',
    sourceRefId: 'wellness-1'
  }
  const entry = { id: 'entry-1', value: 80, isDeleted: false, customMetrics: {} }
  const found = (value: object) =>
    vi.mocked(prisma.bodyMeasurementEntry.findFirst).mockResolvedValue(value as any)

  it.each([
    ['corrected', {}],
    ['deleted', { isDeleted: true }]
  ])('leaves a %s entry untouched', async (_label, state) => {
    const edited = { ...entry, ...state, customMetrics: { userEdited: true } }
    found(edited)

    await expect(bodyMeasurementService.recordEntry(input)).resolves.toBe(edited)
    expect(prisma.bodyMeasurementEntry.update).not.toHaveBeenCalled()
    expect(prisma.bodyMeasurementEntry.create).not.toHaveBeenCalled()
  })

  it('restores an entry removed by a wellness clear only for the athlete', async () => {
    found({ ...entry, isDeleted: true })

    await bodyMeasurementService.recordEntry(input)
    expect(prisma.bodyMeasurementEntry.update).not.toHaveBeenCalled()

    await bodyMeasurementService.recordEntry({ ...input, athleteEntry: true })
    expect(prisma.bodyMeasurementEntry.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ value: 82, isDeleted: false }) })
    )
  })

  it('still updates an unedited entry', async () => {
    found(entry)
    await bodyMeasurementService.recordEntry(input)
    expect(prisma.bodyMeasurementEntry.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ value: 82 }) })
    )
  })

  it('still applies a manual wellness edit', async () => {
    found({ ...entry, customMetrics: { userEdited: true } })
    await bodyMeasurementService.recordEntry({ ...input, source: 'manual_edit' })
    expect(prisma.bodyMeasurementEntry.update).toHaveBeenCalled()
  })

  it('re-reads when the user edits the entry during a provider write', async () => {
    found({ ...entry, customMetrics: { userEdited: true } })
    vi.mocked(prisma.bodyMeasurementEntry.findFirst).mockResolvedValueOnce(entry as any)
    vi.mocked(prisma.bodyMeasurementEntry.update).mockRejectedValue({ code: 'P2025' })

    await bodyMeasurementService.recordEntry(input)

    expect(prisma.bodyMeasurementEntry.update).toHaveBeenCalledTimes(1)
  })
})

describe('readings after a correction', () => {
  beforeEach(() => vi.resetAllMocks())

  const input = {
    userId: 'user-1',
    recordedAt: new Date('2026-03-04'),
    metricKey: 'weight',
    unit: 'kg',
    source: 'withings',
    sourceRefType: 'wellness',
    sourceRefId: 'wellness-1'
  }
  const corrected = {
    id: 'entry-1',
    value: 79,
    isDeleted: false,
    customMetrics: { userEdited: true, previousValues: [80, 81] }
  }

  it.each([80, 81])('ignores a resync of the replaced value %s', async (value) => {
    vi.mocked(prisma.bodyMeasurementEntry.findFirst).mockResolvedValue(corrected as any)

    await bodyMeasurementService.recordEntry({ ...input, value })

    expect(prisma.bodyMeasurementEntry.update).not.toHaveBeenCalled()
  })

  it('records a new reading and remembers the value it replaces', async () => {
    vi.mocked(prisma.bodyMeasurementEntry.findFirst).mockResolvedValue(corrected as any)

    await bodyMeasurementService.recordEntry({ ...input, value: 78 })

    expect(prisma.bodyMeasurementEntry.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          value: 78,
          customMetrics: { userEdited: true, previousValues: [80, 81, 79] }
        })
      })
    )
  })

  it('does not record a zero weight from a provider', async () => {
    await bodyMeasurementService.recordWellnessMetrics(
      'user-1',
      { id: 'wellness-1', date: new Date('2026-03-04'), weight: 0 },
      'withings'
    )

    expect(prisma.bodyMeasurementEntry.create).not.toHaveBeenCalled()
  })
})
