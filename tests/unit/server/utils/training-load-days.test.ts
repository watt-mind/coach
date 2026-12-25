import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recalculateStressAfterDate } from '../../../../server/utils/calculate-workout-stress'
import { generateTrainingContext } from '../../../../server/utils/training-metrics'
import {
  calculatePMCForDateRange,
  getCurrentFitnessSummary,
  getInitialPMCValues,
  startOfLoadDay
} from '../../../../server/utils/training-stress'

const db = vi.hoisted(() => ({ timezone: 'UTC', workouts: [] as any[], wellness: [] as any[] }))

vi.mock('../../../../server/utils/db', () => {
  const matches = (row: any, where: any) =>
    Object.entries(where).every(([key, value]: [string, any]) => {
      if (key === 'OR') return value.some((option: any) => matches(row, option))
      if (value?.array_contains) {
        const [entry] = value.array_contains
        return row[key]?.some((item: any) =>
          Object.keys(entry).every((name) => item[name] === entry[name])
        )
      }
      if (value === null || typeof value !== 'object') return row[key] === value
      if ('not' in value) return row[key] !== value.not
      return (
        (!value.gte || row[key] >= value.gte) &&
        (!value.gt || row[key] > value.gt) &&
        (!value.lt || row[key] < value.lt) &&
        (!value.lte || row[key] <= value.lte)
      )
    })
  const table = (rows: () => any[]) => {
    const findMany = async ({ where, orderBy, select }: any) => {
      // Whole rows of a long history are large.
      if (!select) throw new Error('Select the columns')
      const order = [orderBy].flat()[0]?.date === 'desc' ? -1 : 1
      return rows()
        .filter((row) => matches(row, where))
        .sort((a, b) => order * (a.date - b.date))
        .map((row) => Object.fromEntries(Object.keys(select).map((key) => [key, row[key]])))
    }
    return { findMany, findFirst: async (args: any) => (await findMany(args))[0] ?? null }
  }
  const client: any = {
    user: { findUnique: async () => ({ timezone: db.timezone }) },
    workout: table(() => db.workouts),
    wellness: table(() => db.wellness),
    $executeRaw: async (_sql: unknown, value: string) => {
      if (!value.startsWith('[')) return
      for (const { id, ...loads } of JSON.parse(value)) {
        Object.assign(
          db.workouts.find((row) => row.id === id),
          loads
        )
      }
    }
  }
  client.$transaction = async (run: any) => run(client)
  return { prisma: client }
})

const workout = (
  date: string,
  tss: number | null,
  loads: Partial<Record<'ctl' | 'atl' | 'trainingLoad' | 'hrLoad' | 'trimp', number>> & {
    source?: string
  } = {}
) =>
  db.workouts.push({
    id: `w${db.workouts.length}`,
    userId: 'user-1',
    date: new Date(date),
    durationSec: 3600,
    tss,
    trainingLoad: null,
    hrLoad: null,
    trimp: null,
    ctl: null,
    atl: null,
    source: 'strava',
    isDuplicate: false,
    ...loads
  })
const wellness = (day: string, ctl: number, atl: number, history: any[] = []) =>
  db.wellness.push({ userId: 'user-1', date: new Date(day), ctl, atl, history })

/** What the dashboard, the end of the chart and the coach's prompts show for today. */
async function current(adjusted: boolean) {
  const options = { adjustForTodayUncompletedPlannedTSS: adjusted, timezone: db.timezone }
  const summary = await getCurrentFitnessSummary('user-1', undefined, options)
  const start = new Date('2026-12-01')
  const { loadTrend } = await generateTrainingContext('user-1', start, new Date(), options)
  const initial = await getInitialPMCValues('user-1', start)
  const chart = await calculatePMCForDateRange(
    start,
    summary.day!,
    'user-1',
    initial.ctl,
    initial.atl
  )
  return { summary, prompt: loadTrend, chart }
}

describe('training load of the current day', () => {
  beforeEach(() => {
    Object.assign(db, { timezone: 'UTC', workouts: [], wellness: [] })
    // Noon in Los Angeles, evening in UTC, on December 24 in both.
    vi.useFakeTimers({ now: new Date('2026-12-24T20:00:00.000Z') })
  })
  afterEach(() => vi.useRealTimers())

  it.each([true, false])('decays over seven rest days (adjusted: %s)', async (adjusted) => {
    wellness('2026-12-17', 50, 80)

    const { summary, prompt, chart } = await current(adjusted)

    // 50 * (41/42)^7 = 42.24 and 80 * (6/7)^7 = 27.19; undecayed, the form would be -30.
    expect(summary.ctl).toBeCloseTo(42.24, 2)
    expect(summary.atl).toBeCloseTo(27.19, 2)
    expect(summary.tsb).toBeCloseTo(15.05, 2)
    expect(summary.formStatus.status).toBe('Performance')
    expect(summary.day).toEqual(new Date('2026-12-24'))
    expect(chart.at(-1)).toMatchObject({ ctl: summary.ctl, atl: summary.atl, tsb: summary.tsb })
    expect(prompt).toMatchObject({
      currentCTL: summary.ctl,
      currentATL: summary.atl,
      currentTSB: summary.tsb
    })
  })

  it('decays over the rest days before a planned workout of today', async () => {
    wellness('2026-12-21', 42, 70)
    wellness('2026-12-24', 60, 90)

    const { summary, prompt } = await current(true)

    // Three days: 42 * (41/42)^3 = 39.07 and 70 * (6/7)^3 = 44.08
    expect(summary.ctl).toBeCloseTo(39.07, 2)
    expect(summary.atl).toBeCloseTo(44.08, 2)
    expect(prompt.currentATL).toBe(summary.atl)
    expect((await current(false)).summary).toMatchObject({ ctl: 60, atl: 90 })
  })

  it.each([
    // Today's wellness includes a planned workout; the summary leaves that out.
    ['with wellness for today', true],
    ['without it', false]
  ])("does not count yesterday's evening workout again (%s)", async (_name, hasToday) => {
    db.timezone = 'America/Los_Angeles'
    wellness('2026-12-23', 63, 70)
    if (hasToday) wellness('2026-12-24', 65, 95)
    // 18:00 on December 23 in Los Angeles; the wellness of that day includes it.
    workout('2026-12-24T02:00:00.000Z', 140)

    const { summary, prompt, chart } = await current(true)

    // One day without training: 63 * 41/42 = 61.5 and 70 * 6/7 = 60
    expect(summary.ctl).toBeCloseTo(61.5, 6)
    expect(summary.atl).toBeCloseTo(60, 6)
    expect(prompt.currentATL).toBe(summary.atl)
    expect(chart.at(-2)).toMatchObject({ ctl: 63, atl: 70, tss: 140 })
    expect(chart.at(-1)!.atl).toBeCloseTo(hasToday ? 95 : 60, 6)
  })

  it('counts an evening workout and one of the next morning once each', async () => {
    db.timezone = 'America/Los_Angeles'
    workout('2026-12-22T20:00:00.000Z', 70, { ctl: 70, atl: 70 })
    workout('2026-12-24T02:00:00.000Z', 140)
    workout('2026-12-24T15:00:00.000Z', 70)

    await recalculateStressAfterDate('user-1', new Date('2026-12-23T20:00:00.000Z'))

    // December 23: 70 + (140 - 70) / 42 = 71.667 and 70 + (140 - 70) / 7 = 80
    expect(db.workouts[1].ctl).toBeCloseTo(71.667, 3)
    expect(db.workouts[1].atl).toBeCloseTo(80, 6)
    // December 24: 71.667 + (70 - 71.667) / 42 = 71.627 and 80 + (70 - 80) / 7 = 78.571
    expect(db.workouts[2].ctl).toBeCloseTo(71.627, 3)
    expect(db.workouts[2].atl).toBeCloseTo(78.571, 3)

    for (const adjusted of [true, false]) {
      const { summary, prompt, chart } = await current(adjusted)
      expect(summary.ctl).toBeCloseTo(71.627, 3)
      expect(summary.atl).toBeCloseTo(78.571, 3)
      expect(prompt.currentATL).toBe(summary.atl)
      expect(chart.at(-1)!.atl).toBeCloseTo(summary.atl, 9)
    }
  })

  it('counts a workout that has no stored loads yet', async () => {
    wellness('2026-12-22', 42, 70)
    workout('2026-12-23T10:00:00.000Z', 140)

    // December 23: 70 + 70/7 = 80; December 24: 80 * 6/7 = 68.571
    expect((await current(true)).summary.atl).toBeCloseTo(68.571, 3)
  })

  it.each([
    ['the training load', { trainingLoad: 140, hrLoad: 105, trimp: 210 }, 140],
    ['the heart rate load', { hrLoad: 105, trimp: 210 }, 105],
    ['TRIMP', { hrLoad: 0, trimp: 210 }, 210]
  ])('counts %s of a workout without TSS everywhere', async (_name, loads, expected) => {
    workout('2026-12-22T10:00:00.000Z', 70, { ctl: 70, atl: 70 })
    workout('2026-12-24T10:00:00.000Z', null, loads)
    const atl = 60 + (expected - 60) / 7

    const before = await current(true)
    expect(before.summary.atl).toBeCloseTo(atl, 6)
    expect(before.chart.at(-1)!.tss).toBe(expected)

    await recalculateStressAfterDate('user-1', new Date('2026-12-24T10:00:00.000Z'))
    expect(db.workouts[1].atl).toBeCloseTo(atl, 6)

    const { summary, activityBreakdown } = await generateTrainingContext(
      'user-1',
      new Date('2026-12-01'),
      new Date()
    )
    expect(summary.totalTSS).toBe(70 + expected)
    expect(activityBreakdown[0]!.totalTSS).toBe(70 + expected)
  })

  it.each([
    ['America/Santiago', '2026-09-06', '2026-09-06T04:00:00.000Z'],
    ['Africa/Cairo', '2026-04-24', '2026-04-23T22:00:00.000Z'],
    ['Asia/Beirut', '2026-03-29', '2026-03-28T22:00:00.000Z'],
    ['America/Santiago', '2026-09-07', '2026-09-07T03:00:00.000Z']
  ])('starts the day in %s on %s within that day', (timezone, day, start) => {
    expect(startOfLoadDay(new Date(day), timezone).toISOString()).toBe(start)
  })

  describe('of a provider that may not know all workouts', () => {
    /** One workout a day from December 4 to 23, none today. */
    const trainDaily = (tss: number, loads = {}) => {
      for (let day = 4; day <= 23; day++) {
        workout(`2026-12-${String(day).padStart(2, '0')}T10:00:00.000Z`, tss, loads)
      }
    }
    // 20 days of 30 TSS from zero, then a rest day: 30 * (1 - (41/42)^20) * 41/42
    const ours = 30 * (1 - (41 / 42) ** 20) * (41 / 42)

    it.each([true, false])('ignores its lower fitness (adjusted: %s)', async (adjusted) => {
      trainDaily(30)
      for (const day of ['2026-12-22', '2026-12-23', '2026-12-24']) wellness(day, 1.2, 4)

      const { summary, prompt, chart } = await current(adjusted)

      expect(summary.ctl).toBeCloseTo(ours, 6)
      expect(prompt.currentCTL).toBe(summary.ctl)
      expect(chart.at(-1)!.ctl).toBeCloseTo(ours, 6)
      expect((await getInitialPMCValues('user-1', new Date('2026-12-25'))).ctl).toBeCloseTo(ours, 6)
    })

    it('ignores the loads of its one imported ride, and ours that followed it', async () => {
      trainDaily(30)
      Object.assign(db.workouts[18], { source: 'intervals', ctl: 1.2, atl: 5 })
      Object.assign(db.workouts[19], { ctl: 1.9, atl: 8 })

      const { summary, chart } = await current(true)

      expect(summary.ctl).toBeCloseTo(ours, 6)
      expect(chart.at(-1)!.ctl).toBeCloseTo(ours, 6)
    })

    it('takes over its higher fitness, and keeps it over our own later loads', async () => {
      trainDaily(30)
      wellness('2026-12-22', 60, 50)
      Object.assign(db.workouts[19], { ctl: 11, atl: 28 })

      const { summary, chart } = await current(true)

      // (60 + (30 - 60) / 42) * 41/42
      expect(summary.ctl).toBeCloseTo((60 - 30 / 42) * (41 / 42), 6)
      expect(chart.at(-1)!.ctl).toBeCloseTo(summary.ctl, 6)
    })

    it('takes over the first higher value on the day it arrives', async () => {
      trainDaily(30)
      wellness('2026-12-24', 60, 50)

      expect((await current(false)).summary).toMatchObject({ ctl: 60, atl: 50 })
    })

    it('follows a correction to a slightly lower value', async () => {
      trainDaily(30)
      wellness('2026-12-23', 60, 50)
      wellness('2026-12-24', ours * 0.9, 20)

      expect((await current(false)).summary.ctl).toBeCloseTo(ours * 0.9, 6)
    })

    it('keeps a lower value that the athlete entered, and the days after it', async () => {
      trainDaily(30, { ctl: 11, atl: 28 })
      wellness('2026-12-22', 4, 6, [
        { source: 'manual_edit', changes: { ctl: { old: 11, new: 4 } } }
      ])

      const { summary, chart } = await current(true)

      expect(summary.ctl).toBeCloseTo((4 + 26 / 42) * (41 / 42), 6)
      expect(chart.at(-1)!.ctl).toBeCloseTo(summary.ctl, 6)
    })
  })

  it('treats an unknown timezone as UTC', async () => {
    db.timezone = 'Not/AZone'
    wellness('2026-12-23', 42, 70)

    expect((await getCurrentFitnessSummary('user-1')).atl).toBeCloseTo(60, 6)
  })
})
