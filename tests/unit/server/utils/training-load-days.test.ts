import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recalculateStressAfterDate } from '../../../../server/utils/calculate-workout-stress'
import {
  formatTrainingContextForPrompt,
  generateTrainingContext
} from '../../../../server/utils/training-metrics'
import {
  applySummaryDay,
  calculatePMCForDateRange,
  correctWellnessLoads,
  correctWorkoutLoads,
  getCurrentFitnessSummary,
  getInitialPMCValues,
  startOfLoadDay
} from '../../../../server/utils/training-stress'

const db = vi.hoisted(() => ({ timezone: 'UTC', workouts: [] as any[], wellness: [] as any[] }))

vi.mock('../../../../server/utils/db', () => {
  const matches = (row: any, where: any) =>
    Object.entries(where).every(([key, value]: [string, any]) => {
      if (key === 'OR') return value.some((option: any) => matches(row, option))
      if (key === 'AND') return value.every((condition: any) => matches(row, condition))
      if (value?.path) return row[key]?.[value.path[0]] >= value.gte
      if (value?.array_contains) {
        const entry = Object.entries(value.array_contains[0])
        return row[key]?.some((item: any) => entry.every(([name, field]) => item[name] === field))
      }
      if (value === null || typeof value !== 'object') return row[key] === value
      if ('not' in value) return row[key] !== value.not
      // Like SQL: nothing compares with a missing value.
      if (row[key] == null) return false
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
  client.$queryRaw = async (_sql: unknown, ids: string[]) =>
    db.workouts
      .filter(({ id, rawJson }) => ids.includes(id) && rawJson)
      .map(({ id, rawJson }) => ({ id, ctl: rawJson.icu_ctl, atl: rawJson.icu_atl }))
  client.$transaction = async (run: any) => run(client)
  return { prisma: client }
})

const workout = (
  date: string,
  tss: number | null,
  loads: Partial<Record<'ctl' | 'atl' | 'trainingLoad' | 'hrLoad' | 'trimp', number>> & {
    source?: string
    rawJson?: { icu_ctl: number; icu_atl: number }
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

  it('carries fitness entered on a past day into the workouts after it', async () => {
    workout('2026-12-22T12:00:00.000Z', 42, { ctl: 1, atl: 6 })
    wellness('2026-12-21', 42, 42, [
      { source: 'manual_edit', changedFields: ['ctl', 'atl'], changes: {} }
    ])

    await recalculateStressAfterDate('user-1', new Date('2026-12-21'))

    expect(db.workouts[0]).toMatchObject({ ctl: 42, atl: 42 })
  })

  it("corrects a workout by the athlete's day, not the UTC day", async () => {
    db.timezone = 'America/Los_Angeles'
    // The evening of December 20 and of December 22 in Los Angeles.
    workout('2026-12-21T02:00:00.000Z', 60, { ctl: 47.8, atl: 53.8 })
    workout('2026-12-23T02:00:00.000Z', 60, { ctl: 48, atl: 55 })

    const [alone] = await correctWorkoutLoads('user-1', db.workouts.slice(0, 1))
    expect(alone).toMatchObject({ id: 'w0', ctl: 47.8, atl: 53.8 })
    const both = await correctWorkoutLoads('user-1', db.workouts)
    expect(both[0]).toMatchObject({ ctl: 47.8, atl: 53.8 })
    expect(both[1]!.ctl).toBeGreaterThan(47)
  })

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
    ['the training load', { trainingLoad: 140, hrLoad: 105, trimp: 210 }, 140, 140],
    ['the heart rate load', { hrLoad: 105, trimp: 210 }, 105, 105],
    ['TRIMP', { hrLoad: 0, trimp: 210 }, 210, 0]
  ])(
    'counts %s of a workout without TSS in the loads, and TRIMP in no TSS',
    async (_name, loads, expected, tss) => {
      workout('2026-12-22T10:00:00.000Z', 70, { ctl: 70, atl: 70 })
      workout('2026-12-24T10:00:00.000Z', null, loads)
      const atl = 60 + (expected - 60) / 7

      const before = await current(true)
      expect(before.summary.atl).toBeCloseTo(atl, 6)
      expect(before.chart.at(-1)!.tss).toBe(expected)

      await recalculateStressAfterDate('user-1', new Date('2026-12-24T10:00:00.000Z'))
      expect(db.workouts[1].atl).toBeCloseTo(atl, 6)

      const context = await generateTrainingContext('user-1', new Date('2026-12-01'), new Date())
      const { summary, activityBreakdown } = context
      expect(before.chart.at(-1)!.tss - (before.chart.at(-1)!.trimpLoad ?? 0)).toBe(tss)
      expect(summary).toMatchObject({ totalTSS: 70 + tss, totalTrimp: expected - tss })
      expect(summary.avgTSS).toBe(tss ? (70 + tss) / 2 : 70)
      expect(activityBreakdown[0]).toMatchObject({ totalTSS: 70 + tss, totalTrimp: expected - tss })
      const text = formatTrainingContextForPrompt(context)
      expect(text).toContain(`${70 + tss} TSS${tss ? '' : ', 210 TRIMP'}`)
      expect(text.includes('Weekly TSS Average')).toBe(tss > 0)
    }
  )

  it('keeps the fitness from an earlier wellness history when it recalculates', async () => {
    wellness('2026-12-22', 60, 70)
    workout('2026-12-23T10:00:00.000Z', 84)

    // 60 + (84 - 60) / 42 = 60.571, then * 41/42 = 59.13; 70 + (84 - 70) / 7 = 72, then * 6/7
    const { summary, chart } = await current(true)
    expect(summary.ctl).toBeCloseTo(59.13, 2)
    expect(summary.atl).toBeCloseTo(61.71, 2)

    for (const from of ['2026-12-23T10:00:00.000Z', '1970-01-01']) {
      await recalculateStressAfterDate('user-1', new Date(from))
      expect(db.workouts[0].ctl).toBeCloseTo(60.571, 3)
      expect(await current(true)).toMatchObject({ summary: { ctl: summary.ctl }, chart })
    }
  })

  it.each([true, false])(
    'counts the workouts of an athlete without any stored loads (adjusted: %s)',
    async (adjusted) => {
      workout('2026-11-20T10:00:00.000Z', 60)
      workout('2026-12-23T10:00:00.000Z', 84)

      const { summary, prompt, chart } = await current(adjusted)

      // (60 / 42 * (41/42)^33 + 84 / 42) * 41/42
      expect(summary.ctl).toBeCloseTo(2.582, 3)
      expect(chart.at(-1)).toMatchObject({ ctl: summary.ctl, atl: summary.atl })
      expect(prompt.currentCTL).toBe(summary.ctl)

      await recalculateStressAfterDate('user-1', new Date(0))
      expect((await current(adjusted)).summary.ctl).toBeCloseTo(summary.ctl, 9)
    }
  )

  it.each([
    [['ctl', 'atl'], 70, 90],
    // 42 * 41/42 = 41 and 49 * 6/7 = 42
    [['ctl'], 70, 42],
    [['atl'], 41, 90],
    [[], 41, 42]
  ])("keeps the athlete's own %j for today", async (fields, ctl, atl) => {
    wellness('2026-12-23', 42, 49)
    wellness('2026-12-24', 70, 90, [{ source: 'manual_edit', changedFields: fields }])

    const { summary } = await current(true)

    expect(summary.ctl).toBeCloseTo(ctl, 6)
    expect(summary.atl).toBeCloseTo(atl, 6)
    const [today] = applySummaryDay(
      await correctWellnessLoads('user-1', db.wellness.slice(1)),
      summary
    )
    expect(today).toMatchObject({ ctl: summary.ctl, atl: summary.atl })
  })

  it.each([
    ['America/Santiago', '2026-09-06', '2026-09-06T04:00:00.000Z'],
    ['Africa/Cairo', '2026-04-24', '2026-04-23T22:00:00.000Z'],
    ['Asia/Beirut', '2026-03-29', '2026-03-28T22:00:00.000Z'],
    ['America/Santiago', '2026-09-07', '2026-09-07T03:00:00.000Z']
  ])('starts the day in %s on %s within that day', (timezone, day, start) => {
    expect(startOfLoadDay(new Date(day), timezone).toISOString()).toBe(start)
  })

  describe('with a provider that may know few of the workouts', () => {
    const DAY_MS = 24 * 60 * 60 * 1000
    const DAYS = 300
    const TODAY = Date.UTC(2026, 11, 24)
    const dayAt = (index: number) => new Date(TODAY - (DAYS - 1 - index) * DAY_MS)
    /** The CTL and ATL of one TSS a day, from zero. */
    const running = (tss: number[]) => {
      let [ctl, atl] = [0, 0]
      return tss.map((value) => {
        ctl += (value - ctl) / 42
        atl += (value - atl) / 7
        return { ctl, atl }
      })
    }
    const edit = (...fields: string[]) => [
      {
        source: 'manual_edit',
        changes: Object.fromEntries(fields.map((field) => [field, { old: 1, new: 2 }]))
      }
    ]

    /**
     * 300 days up to today that repeat a week. The provider's loads come with the wellness, or
     * with each workout that it knows.
     */
    const train = (
      here: number[],
      provider: number[],
      { effort = (_index: number): number => 1, stop = DAYS, feed = 'wellness' } = {}
    ) => {
      const days = Array.from({ length: DAYS }, (_, index) => index)
      const hereOn = (index: number) => here[index % here.length]! * effort(index)
      const thereOn = (index: number) =>
        index < stop ? provider[index % provider.length]! * effort(index) : 0
      const own = running(days.map(hereOn))
      const theirs = running(days.map(thereOn))
      for (const index of days) {
        const { ctl, atl } = theirs[index]!
        if (hereOn(index)) {
          const date = new Date(dayAt(index).getTime() + DAY_MS / 2).toISOString()
          const sent = feed === 'workouts' && thereOn(index) > 0
          workout(
            date,
            hereOn(index),
            sent ? { source: 'intervals', rawJson: { icu_ctl: ctl, icu_atl: atl } } : {}
          )
        }
        if (feed === 'wellness') wellness(dayAt(index).toISOString(), ctl, atl)
      }
      return { own, theirs }
    }
    const chart = async (days: number, exactProviderLoads = false) => {
      const start = dayAt(DAYS - days)
      const options = { exactProviderLoads }
      const { ctl, atl } = await getInitialPMCValues('user-1', start, undefined, options)
      const range = [start, new Date(TODAY), 'user-1', ctl, atl, undefined] as const
      return calculatePMCForDateRange(...range, options)
    }
    const largestJump = (metrics: { ctl: number }[]) =>
      Math.max(...metrics.slice(1).map((m, i) => Math.abs(m.ctl - metrics[i]!.ctl)))

    it.each([
      ['a quarter of the load is missing there', [80, 0, 80, 0, 120, 90, 0], [80, 0, 80, 0, 120]],
      ['our TSS is 1.6 times theirs', [128, 0, 128, 0, 192, 0, 0], [80, 0, 80, 0, 120]]
    ])('keeps its values when %s', async (_name, here, provider) => {
      const { theirs } = train(here, [...provider, 0, 0])

      const metrics = await chart(200)

      metrics.forEach((metric, i) => expect(metric).toMatchObject(theirs[DAYS - 200 + i]!))
    })

    it('uses ours when it knows a tenth of the load', async () => {
      const { own } = train([60, 0, 60, 0, 90, 90, 0], [0, 0, 30, 0, 0, 0, 0])

      const { summary, prompt } = await current(false)

      // The 180 days that count hold all but 1.3% of it.
      expect(summary.ctl / own.at(-1)!.ctl).toBeCloseTo(1, 1)
      expect(summary.atl).toBeCloseTo(own.at(-1)!.atl, 6)
      expect(prompt.currentCTL).toBe(summary.ctl)
    })

    it.each([
      ['half', [60, 0, 60, 0, 60, 180, 0], [60, 0, 60, 0, 60, 0, 0]],
      ['about 70%', [60, 0, 60, 0, 70, 210, 0], [60, 0, 60, 0, 0, 0, 0]]
    ])(
      'has no cliff, and one result for all ranges, when %s is missing',
      async (_n, here, prov) => {
        const { own } = train(here, prov)

        const metrics = await chart(200)

        expect(largestJump(metrics)).toBeLessThan(1.5 * largestJump(own))
        for (const days of [1, 7, 90]) expect(await chart(days)).toEqual(metrics.slice(-days))
        const { ctl, atl } = metrics.at(-1)!
        expect((await current(false)).summary).toMatchObject({ ctl, atl })
      }
    )

    it('shows its values unchanged where they are promised', async () => {
      const { theirs } = train([60, 0, 60, 0, 90, 90, 0], [0, 0, 30, 0, 0, 0, 0])

      const metrics = await chart(30, true)

      metrics.forEach((metric, i) => expect(metric).toMatchObject(theirs[DAYS - 30 + i]!))
      expect(
        await getCurrentFitnessSummary('user-1', undefined, { exactProviderLoads: true })
      ).toMatchObject(theirs.at(-1)!)
    })

    it('shows the loads it sent with workouts unchanged there, not the corrected ones', async () => {
      const { theirs } = train([60, 0, 60, 0, 90, 90, 0], [0, 0, 30, 0, 0, 0, 0], {
        feed: 'workouts'
      })
      await recalculateStressAfterDate('user-1', new Date(0))
      const sent = db.workouts.findLast((row) => row.rawJson)
      const sentOn = DAYS - 1 - (TODAY + DAY_MS / 2 - sent.date) / DAY_MS
      expect(sent.ctl).toBeGreaterThan(5 * sent.rawJson.icu_ctl)

      for (const days of [30, DAYS - sentOn, 1]) {
        const metrics = await chart(days, true)
        const summary = await getCurrentFitnessSummary('user-1', undefined, {
          exactProviderLoads: true
        })
        expect(metrics.at(-1)!.ctl).toBeCloseTo(summary.ctl, 9)
        expect(summary.ctl).toBeLessThan(theirs[sentOn]!.ctl + 10)
        const shown = metrics[sentOn - DAYS + days]
        if (shown) expect(shown).toMatchObject(theirs[sentOn]!)
      }
    })

    it('shows ours there if it never sent any', async () => {
      const { own } = train([60, 0, 60, 0, 90, 90, 0], [0], { feed: 'workouts' })
      await recalculateStressAfterDate('user-1', new Date(0))

      expect((await chart(30, true)).at(-1)!.ctl).toBeCloseTo(own.at(-1)!.ctl, 6)
    })

    it('does not show a fresh form when it stops receiving the workouts', async () => {
      const week = [80, 0, 80, 0, 120, 90, 0]
      const { own, theirs } = train(week, week, { stop: DAYS - 60 })

      const metrics = await chart(60)

      const form = (loads: { ctl: number; atl: number }) => loads.ctl - loads.atl
      const excess = (loads: { ctl: number; atl: number }[]) =>
        loads.filter((day, i) => form(day) - form(own[DAYS - 60 + i]!) > 20).length
      expect(excess(theirs.slice(-60))).toBeGreaterThan(20)
      expect(excess(metrics)).toBeLessThan(3)
      expect(largestJump(metrics)).toBeLessThan(1.5 * largestJump(own))
    })

    it.each([
      ['a taper and a rest week', (index: number) => (index < 214 ? 0.4 : 0), 221],
      ['a break of five weeks', () => 0, 235]
    ])('keeps its values in %s with 1.35 times their TSS here', async (_name, rest, end) => {
      const week = [80, 0, 80, 0, 120, 90, 0]
      const { theirs } = train(
        week.map((tss) => tss * 1.35),
        week,
        { effort: (index) => (index >= 200 && index < end ? rest(index) : 1) }
      )

      const metrics = await chart(150)

      metrics.forEach((metric, i) => expect(metric).toMatchObject(theirs[DAYS - 150 + i]!))
    })

    it.each(['wellness', 'workouts'])(
      'stores the same mixed values when recalculated again (loads with the %s)',
      async (feed) => {
        train([60, 0, 60, 0, 60, 180, 0], [60, 0, 60, 0, 60, 0, 0], { feed, stop: DAYS - 40 })
        await recalculateStressAfterDate('user-1', new Date(0))
        const read = () => db.workouts.map(({ ctl, atl }) => ({ ctl, atl }))
        const [stored, shown] = [read(), await chart(200)]
        if (feed === 'workouts') {
          const mixed = db.workouts.filter((w) => w.rawJson && w.ctl > w.rawJson.icu_ctl + 1)
          expect(mixed.length).toBeGreaterThan(50)
        }

        await recalculateStressAfterDate('user-1', new Date(0))
        expect(read()).toEqual(stored)
        for (const index of [100, 201, DAYS - 41, DAYS - 20]) {
          await recalculateStressAfterDate('user-1', dayAt(index))
          expect(read()).toEqual(stored)
        }
        expect(await chart(200)).toEqual(shown)
      }
    )

    it.each([
      ['all', [60, 0, 60, 0, 60, 180, 0]],
      ['half', [60, 0, 60, 0, 60, 0, 0]],
      ['few', [0, 0, 30, 0, 0, 0, 0]]
    ])(
      'changes nothing after its wellness ended, when it knew %s of them',
      async (_n, provider) => {
        train([60, 0, 60, 0, 60, 180, 0], provider)
        db.wellness.length = DAYS - 40
        const shown = await chart(200)

        for (const index of [0, 100, DAYS - 41, DAYS - 20, 0]) {
          await recalculateStressAfterDate('user-1', dayAt(index))
          const metrics = await chart(200)
          metrics.forEach(({ ctl, atl }, i) => {
            expect(ctl).toBeCloseTo(shown[i]!.ctl, 6)
            expect(atl).toBeCloseTo(shown[i]!.atl, 6)
          })
          const { ctl, atl } = metrics.at(-1)!
          expect((await current(false)).summary).toMatchObject({ ctl, atl })
          expect((await chart(7)).at(-1)).toMatchObject({ ctl, atl })
        }
      }
    )

    it('corrects wellness records as in the chart', async () => {
      train([60, 0, 60, 0, 90, 90, 0], [0, 0, 30, 0, 0, 0, 0])
      const records = db.wellness.slice(-30).reverse()
      const empty = { date: dayAt(DAYS - 40), ctl: null, atl: null }

      const corrected = await correctWellnessLoads('user-1', [...records, empty])

      const metrics = await chart(30)
      expect(corrected.slice(0, 30).map(({ ctl }) => ctl)).toEqual(
        metrics.map(({ ctl }) => ctl).reverse()
      )
      expect(corrected[30]).toEqual(empty)
    })

    it('ignores the loads of one imported ride, and ours that were stored after it', async () => {
      for (let day = 4; day <= 23; day++) {
        workout(`2026-12-${String(day).padStart(2, '0')}T10:00:00.000Z`, 30)
      }
      Object.assign(db.workouts[18], { source: 'intervals', ctl: 1.2, atl: 5 })
      Object.assign(db.workouts[19], { ctl: 1.9, atl: 8 })

      const { summary, chart: metrics } = await current(true)

      // 20 days of 30 TSS from zero, then a rest day
      expect(summary.ctl).toBeCloseTo(30 * (1 - (41 / 42) ** 20) * (41 / 42), 6)
      expect(metrics.at(-1)!.ctl).toBe(summary.ctl)
    })

    it('takes over the history of a new connection', async () => {
      workout('2026-12-23T10:00:00.000Z', 80)
      wellness('2026-12-24', 60, 50)

      expect((await current(false)).summary).toMatchObject({ ctl: 60, atl: 50 })
    })

    it('follows it after the athlete entered a lower value', async () => {
      const { theirs } = train([80, 0, 80, 0, 120, 90, 0], [0, 0, 60, 0, 0, 0, 0])
      Object.assign(db.wellness[DAYS - 3], { ctl: 9, atl: 9, history: edit('ctl', 'atl') })

      const metrics = await chart(10)

      expect(metrics.at(-3)).toMatchObject({ ctl: 9, atl: 9 })
      expect(metrics.at(-1)!.ctl).toBe(theirs.at(-1)!.ctl)
    })

    it.each([
      ['atl', { atl: 20 }],
      ['ctl', { ctl: 30 }]
    ])('keeps an entered %s when it knows few of the workouts', async (field, value) => {
      const { own } = train([80, 0, 80, 0, 120, 90, 0], [0, 0, 60, 0, 0, 0, 0])
      Object.assign(db.wellness[DAYS - 3], { ...value, history: edit(field) })

      const metrics = await chart(10)

      const other = field === 'atl' ? 'ctl' : 'atl'
      expect(metrics.at(-3)).toMatchObject(value)
      expect(metrics.at(-3)![other] / own.at(-3)![other]).toBeCloseTo(1, 1)
    })

    it('does not reject it because the athlete entered a higher value', async () => {
      const { theirs } = train([80, 0, 80, 0, 120, 0, 0], [80, 0, 80, 0, 120, 0, 0])
      Object.assign(db.wellness[DAYS - 3], {
        ctl: 150,
        atl: 150,
        history: edit('ctl', 'atl')
      })

      const metrics = await chart(10)

      expect(metrics.at(-3)).toMatchObject({ ctl: 150, atl: 150 })
      expect(metrics.at(-2)).toMatchObject(theirs.at(-2)!)
    })
  })

  it('treats an unknown timezone as UTC', async () => {
    db.timezone = 'Not/AZone'
    wellness('2026-12-23', 42, 70)

    expect((await getCurrentFitnessSummary('user-1')).atl).toBeCloseTo(60, 6)
  })

  it('leaves out wellness filled in ahead of today', async () => {
    db.timezone = 'America/Los_Angeles'
    wellness('2026-12-24', 50, 45)
    wellness('2026-12-29', 60, 80)
    workout('2026-12-28T18:00:00.000Z', 100, { ctl: 70, atl: 90 })

    const summary = await getCurrentFitnessSummary('user-1')

    expect(summary).toMatchObject({ ctl: 50, atl: 45, day: new Date('2026-12-24') })
  })
})

describe('the weekly average of someone who has just started recording', () => {
  beforeEach(() => {
    db.workouts.length = 0
    db.wellness.length = 0
  })
  const average = async () => {
    const context = await generateTrainingContext(
      'user-1',
      new Date('2026-06-01T00:00:00Z'),
      new Date('2026-06-30T23:59:59Z')
    )
    return context.loadTrend.weeklyTSSAvg
  }

  it('counts the days since the first recording, at least seven', async () => {
    for (const day of ['26', '28', '30']) workout(`2026-06-${day}T08:00:00Z`, 60)
    expect(await average()).toBeCloseTo(180)
  })

  it('counts the whole period, rest days too, with an older history', async () => {
    workout('2026-01-05T08:00:00Z', 60)
    for (const day of ['26', '28', '30']) workout(`2026-06-${day}T08:00:00Z`, 60)
    expect(await average()).toBeCloseTo((180 / 30) * 7)
  })
})
