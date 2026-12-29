import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { formatReadiness } from '../../../../shared/readiness'
import { formatPromptSkinTemperature } from '../../../../server/utils/ai-prompt-format'
import { prisma } from '../../../../server/utils/db'
import { normalizeOuraWellness } from '../../../../server/utils/oura'
import { wellnessRepository } from '../../../../server/utils/repositories/wellnessRepository'
import { GarminService } from '../../../../server/utils/services/garminService'
import {
  getCanonicalWellnessStress,
  getWellnessAnalysisInputs,
  ownedWhoopSleep,
  skinTemperature
} from '../../../../server/utils/wellness'

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    integration: { findUnique: vi.fn() },
    wellness: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() }
  }
}))

const userId = 'user-1'
const date = new Date('2026-12-20T00:00:00Z')
const stored = (values: Record<string, unknown>) =>
  ({ id: 'w1', userId, date, updatedAt: date, rawJson: {}, history: [], ...values }) as any
const conflict = () =>
  new Prisma.PrismaClientKnownRequestError('Changed', { code: 'P2025', clientVersion: '7' })
const written = () => vi.mocked(prisma.wellness.update).mock.calls.at(-1)![0].data as any

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(prisma.wellness.update).mockImplementation((async ({ data }: any) => data) as any)
  vi.mocked(prisma.wellness.create).mockImplementation((async ({ data }: any) => data) as any)
})

describe('Intervals.icu wellness', () => {
  it('keeps the scale a readiness was imported with when the setting changes', async () => {
    vi.mocked(prisma.wellness.findUnique).mockResolvedValue(null)
    const data = { userId, date, readiness: 8 }

    await wellnessRepository.upsert(userId, date, data, data, 'intervals', {
      readinessScale: undefined
    })

    const { history } = (vi.mocked(prisma.wellness.create).mock.calls[0]![0] as any).data
    expect(formatReadiness(8, { history, readinessScale: 'HRV4TRAINING' })).toBe('8/10')
  })

  it('removes a withdrawn injury and comment, but not an entered one', async () => {
    const data = { userId, date, injury: null, comments: null, rawJson: { id: '2026-12-20' } }
    const options = { clearFields: ['injury', 'comments'], replaceRawJson: true }
    const row = stored({ injury: '4', comments: 'Knee', rawJson: { injury: 4, comments: 'Knee' } })

    vi.mocked(prisma.wellness.findUnique).mockResolvedValue(row)
    await wellnessRepository.upsert(userId, date, data, data, 'intervals', options)
    expect(written()).toMatchObject({ injury: null, comments: null })
  })

  it('remembers a later revision that carries the values already stored', async () => {
    const row = stored({ rawJson: { hrv: 50, updated: '2026-12-20T08:00:00Z' } })
    vi.mocked(prisma.wellness.findUnique).mockResolvedValue(row)
    vi.mocked(prisma.wellness.updateMany).mockResolvedValue({ count: 1 })

    await wellnessRepository.advanceRevision(row, '2026-12-20T10:00:00Z')
    await wellnessRepository.advanceRevision(row, '2026-12-20T07:00:00Z')

    expect(prisma.wellness.updateMany).toHaveBeenCalledTimes(1)
    expect(vi.mocked(prisma.wellness.updateMany).mock.calls[0]![0].data.rawJson).toEqual({
      hrv: 50,
      updated: '2026-12-20T10:00:00Z'
    })
  })
})

describe('reading stored values', () => {
  it('keeps reported stress after another provider wrote something else', () => {
    const history = [
      { source: 'intervals', changes: { stress: { old: null, new: 10 } } },
      { source: 'withings', changes: { weight: { old: null, new: 70 } } }
    ]
    expect(getCanonicalWellnessStress({ stress: 10, lastSource: 'withings', history })).toBe(10)
    expect(
      getCanonicalWellnessStress({
        stress: 4,
        lastSource: 'withings',
        history: [{ source: 'garmin', changes: { stress: { old: null, new: 4 } } }]
      })
    ).toBeNull()
  })

  it('shows no WHOOP stages for a night the athlete cleared', () => {
    const day = {
      sleepSecs: null,
      sleepHours: null,
      rawJson: { sleep: { score: {} } },
      history: [
        { source: 'whoop', changes: 'created' },
        { source: 'manual_edit', changedFields: ['sleepSecs', 'sleepHours'] }
      ]
    }
    expect(ownedWhoopSleep(day)).toBeUndefined()
  })

  it('reads a corrected or cleared skin temperature instead of the raw one', () => {
    const rawJson = { recovery: { score: { skin_temp_celsius: 33 } } }
    const edited = [{ source: 'manual_edit', changedFields: ['skinTemp'] }]

    expect(skinTemperature({ skinTemp: 32, rawJson })).toBe(32)
    expect(skinTemperature({ skinTemp: null, rawJson, history: edited })).toBeNull()
    expect(getWellnessAnalysisInputs({ skinTemp: 32, rawJson })).not.toBe(
      getWellnessAnalysisInputs({ skinTemp: 33, rawJson })
    )
    expect(formatPromptSkinTemperature(0.5, 'Fahrenheit')).toBe('+0.9°F from baseline')
  })
})

describe('provider imports', () => {
  it('does not take an Oura nap for the night', () => {
    const nap = { type: 'late_nap', total_sleep_duration: 1800, average_hrv: 60 }
    const night = { type: 'sleep', total_sleep_duration: 9000 }
    const normalize = (periods: any[]) =>
      normalizeOuraWellness(null, null, null, periods, userId, date)!

    expect(normalize([nap])).toMatchObject({ sleepSecs: null, hrv: null })
    expect(normalize([nap, night]).sleepSecs).toBe(9000)
  })

  it('takes several short Oura sleeps together for the night', () => {
    const part = (minutes: number, average_hrv: number) => ({
      type: 'sleep',
      total_sleep_duration: minutes * 60,
      deep_sleep_duration: 600,
      average_hrv
    })
    const normalize = (periods: any[]) =>
      normalizeOuraWellness(null, null, null, periods, userId, date)!

    expect(normalize([part(90, 40), part(110, 55), part(80, 45)])).toMatchObject({
      sleepSecs: 280 * 60,
      sleepDeepSecs: 1800,
      hrv: 55
    })
    // One part alone could pass for a night
    expect(normalize([part(135, 40), part(120, 55)]).sleepSecs).toBe(255 * 60)
    expect(normalize([part(60, 40), part(80, 45)])).toMatchObject({ sleepSecs: null, hrv: null })
  })

  it('keeps the analysis when another part of the day hardly moves the Garmin oxygen', async () => {
    const parts = { 1: { sum: 970, count: 10 } }
    vi.mocked(prisma.wellness.findUnique).mockResolvedValue(
      stored({ spO2: 97, aiAnalysisStatus: 'COMPLETED', rawJson: { garminSpO2: parts } })
    )

    await GarminService.processPulseOx(userId, [
      { calendarDate: '2026-12-20', startTimeInSeconds: 2, timeOffsetSpo2Values: { 0: 95, 60: 96 } }
    ])

    expect(written()).toMatchObject({ spO2: 97 })
    expect(written()).not.toHaveProperty('aiAnalysisStatus')
    expect(written()).not.toHaveProperty('history')
  })

  it('counts the Garmin samples that another delivery saved at the same time', async () => {
    const part = (sum: number) => ({ sum, count: 1 })
    vi.mocked(prisma.wellness.findUnique)
      .mockResolvedValueOnce(stored({}))
      .mockResolvedValue(stored({ spO2: 94, rawJson: { garminSpO2: { 1: part(94) } } }))
    vi.mocked(prisma.wellness.update).mockRejectedValueOnce(conflict())

    await GarminService.processPulseOx(userId, [
      { calendarDate: '2026-12-20', startTimeInSeconds: 2, timeOffsetSpo2Values: { 0: 98 } }
    ])

    expect(written()).toMatchObject({
      spO2: 96,
      rawJson: { garminSpO2: { 1: part(94), 2: part(98) } }
    })
  })

  it('stores Garmin oxygen and respiration averaged over the parts of a day', async () => {
    let row = stored({})
    vi.mocked(prisma.wellness.findUnique).mockImplementation((async () => row) as any)
    vi.mocked(prisma.wellness.update).mockImplementation((async ({ data }: any) => {
      row = { ...row, ...data }
      return row
    }) as any)
    const part = (start: number, values: Record<string, number>) => ({
      calendarDate: '2026-12-20',
      startTimeInSeconds: start,
      ...values
    })

    await GarminService.processRespiration(userId, [
      part(1, { timeOffsetEpochToBreaths: { 0: 12, 60: -2 } } as any),
      part(2, { timeOffsetEpochToBreaths: { 0: 16 } } as any)
    ])
    await GarminService.processPulseOx(userId, [
      part(1, { timeOffsetSpo2Values: { 0: 96, 60: 98 } } as any)
    ])

    expect(row).toMatchObject({ respiration: 14, spO2: 97 })
  })
})

describe('recovery values of several devices on one day', () => {
  const day = async (...writes: [source: string, values: Record<string, unknown>][]) => {
    let row: any = null
    vi.mocked(prisma.wellness.findUnique).mockImplementation((async () => row) as any)
    vi.mocked(prisma.wellness.create).mockImplementation((async ({ data }: any) => {
      row = { ...stored({}), ...data }
      return row
    }) as any)
    vi.mocked(prisma.wellness.update).mockImplementation((async ({ data }: any) => {
      row = { ...row, ...data }
      return row
    }) as any)
    for (const [source, values] of writes) {
      const data = { userId, date, ...values }
      await wellnessRepository.upsert(userId, date, data, data, source, {
        clearFields: Object.keys(values)
      })
    }
    return row
  }
  const whoop = { hrv: 60, restingHr: 48, recoveryScore: 80 }
  const garmin = { hrv: 45, restingHr: 52, recoveryScore: 30, steps: 9000 }

  it('are those of the recovery device, whichever syncs first', async () => {
    const expected = { ...whoop, steps: 9000 }
    expect(await day(['whoop', whoop], ['garmin', garmin])).toMatchObject(expected)
    expect(await day(['garmin', garmin], ['whoop', whoop])).toMatchObject(expected)
    expect(
      await day(['garmin', garmin], ['whoop', whoop], ['garmin', { ...garmin, hrv: 46 }])
    ).toMatchObject(expected)
  })

  it('come from another device where the preferred one has none', async () => {
    const row = await day(['whoop', { hrv: 60, spO2: null }], ['garmin', { ...garmin, spO2: 96 }])
    expect(row).toMatchObject({ hrv: 60, restingHr: 52, spO2: 96 })
    // Nor does an empty value of one device clear that of another
    expect(await day(['garmin', { hrv: 45 }], ['whoop', { hrv: null }])).toMatchObject({ hrv: 45 })
  })

  it('follow corrections of their own device, and a device rather than an app', async () => {
    expect(await day(['whoop', { hrv: 60 }], ['whoop', { hrv: 55 }])).toMatchObject({ hrv: 55 })
    const intervals: [string, object] = ['intervals', { hrv: 44, rawJson: { hrv: 44 } }]
    expect(await day(intervals as any, ['garmin', garmin], intervals as any)).toMatchObject({
      hrv: 45
    })
  })

  it('belong to the preferred device also when it sends the same value', async () => {
    const watch = (restingHr: number): [string, object] => ['garmin', { restingHr }]
    const row = await day(watch(48) as any, ['whoop', { restingHr: 48 }], watch(47) as any)
    expect(row.restingHr).toBe(48)
    const again = await day(
      watch(48) as any,
      ['whoop', { restingHr: 48 }],
      ['whoop', { restingHr: 48 }]
    )
    expect(again.history).toHaveLength(2)
  })

  it('are not the pulse of a scale', async () => {
    const intervals = (restingHr: number) => ['intervals', { restingHr }] as any
    const scale = ['withings', { restingHr: 71 }] as any
    expect((await day(intervals(46), scale, intervals(45))).restingHr).toBe(45)
    expect((await day(scale, intervals(46))).restingHr).toBe(46)
    expect((await day(scale)).restingHr).toBe(71)
  })

  it('are open to every device after their own was removed', async () => {
    const history = [
      { source: 'garmin', changes: 'created' },
      { source: 'whoop', changes: { hrv: { old: 45, new: 60 } } },
      { source: 'whoop', changes: { hrv: { old: 60, new: 45 } }, isRemoval: true }
    ]
    vi.mocked(prisma.wellness.findUnique).mockResolvedValue(stored({ hrv: 45, history }))
    await wellnessRepository.upsert(userId, date, { hrv: 47 } as any, { hrv: 47 }, 'garmin')
    expect(written()).toMatchObject({ hrv: 47 })

    // WHOOP had sent the same value as the watch, so removing its own changed nothing
    const same = [
      { source: 'garmin', changes: 'created' },
      { source: 'whoop', changes: {}, recoveryFields: ['hrv'] },
      { source: 'whoop', changes: {}, isRemoval: true }
    ]
    vi.mocked(prisma.wellness.findUnique).mockResolvedValue(stored({ hrv: 45, history: same }))
    await wellnessRepository.upsert(userId, date, { hrv: 46 } as any, { hrv: 46 }, 'garmin')
    expect(written()).toMatchObject({ hrv: 46 })
  })
})
