import { describe, expect, it } from 'vitest'
import { UI_LOCALES } from '../../../../shared/ui-locale'
import { coachNotice } from '../../../../server/utils/coach-notices'
import {
  findProactiveAlerts,
  isUnwellDay,
  sessionsDoneUnlinked,
  type AlertInputs
} from '../../../../server/utils/proactive-alerts'

const today = new Date('2026-06-15T00:00:00Z')
const daysAgo = (days: number) => new Date(today.getTime() - days * 86_400_000)

type Night = Partial<AlertInputs['wellness'][number]> & { date: Date }
const night = (day: Night) => ({
  hrv: null,
  hrvSdnn: null,
  sleepSecs: null,
  sleepHours: null,
  tags: null,
  injury: null,
  ...day
})
const session = (days: number, extra = {}) => ({
  date: daysAgo(days),
  type: 'Ride',
  durationSec: 5400,
  tss: 90,
  workIntensity: 0.8,
  ...extra
})
const unplanned = (days: number, extra = {}) => ({
  day: daysAgo(days).toISOString().slice(0, 10),
  type: 'Ride',
  durationSec: 5400,
  tss: 85,
  ...extra
})
const loads = (usual: number, week: number, tsb = -25) => [
  ...Array.from({ length: 28 }, () => ({ tss: usual / 7, tsb: 0 })),
  ...Array.from({ length: 7 }, () => ({ tss: week / 7, tsb }))
]
/** 20 usual nights, then the given ones, the last of them today. */
const nights = (usual: (i: number) => Partial<Night>, last: Partial<Night>[]) => [
  ...Array.from({ length: 20 }, (_, i) =>
    night({ date: daysAgo(last.length + 19 - i), ...usual(i) })
  ),
  ...last.map((values, i) => night({ date: daysAgo(last.length - 1 - i), ...values }))
]
const find = (inputs: Partial<AlertInputs>) =>
  findProactiveAlerts({
    today,
    loads: [],
    wellness: [],
    openSessions: [],
    trainedDays: new Set(['2026-06-14']),
    unplannedWorkouts: [],
    daysOff: new Set(),
    ...inputs
  })

describe('proactive alerts (CW-1383)', () => {
  it('says nothing without data', () => {
    expect(find({})).toEqual([])
  })

  it('warns when the load rose fast and the athlete is tired', () => {
    expect(find({ loads: loads(300, 480) })).toEqual([{ kind: 'load', percent: 60 }])
    expect(find({ loads: loads(300, 420) })).toEqual([])
    expect(find({ loads: loads(300, 480, -5) })).toEqual([])
    // Steady training of an athlete with two weeks of history
    const steady = Array.from({ length: 35 }, (_, i) => ({ tss: i < 21 ? 0 : 60, tsb: -34 }))
    expect(find({ loads: steady })).toEqual([])
    // Coming back from a break is not overload
    expect(find({ loads: loads(50, 200) })).toEqual([])
  })

  it('warns when the HRV was low three times in a row', () => {
    const usual = (i: number) => ({ hrv: 60 + (i % 2 ? 4 : -4) })
    expect(find({ wellness: nights(usual, [{ hrv: 50 }, { hrv: 48 }, { hrv: 51 }]) })).toEqual([
      { kind: 'hrv' }
    ])
    expect(find({ wellness: nights(usual, [{ hrv: 50 }, { hrv: 60 }, { hrv: 51 }]) })).toEqual([])
  })

  it('needs recent nights and enough of them to compare with', () => {
    const wellness = nights(() => ({ hrv: 60 }), [{ hrv: 40 }, { hrv: 40 }, { hrv: 40 }])
    expect(find({ wellness })).toHaveLength(1)
    expect(find({ wellness: wellness.slice(10) })).toEqual([])
    expect(find({ wellness, today: new Date('2026-06-17T00:00:00Z') })).toEqual([])
  })

  it('needs the three nights to be in a row', () => {
    const wellness = nights(
      () => ({ sleepHours: 8 }),
      [{ sleepHours: 5 }, { sleepHours: null }, { sleepHours: 5 }, { sleepHours: 5 }]
    )
    expect(find({ wellness })).toEqual([])
  })

  it('takes a session that was moved by a day as done', () => {
    const openSessions = [session(2), session(4), session(6)]
    // One unplanned workout stands in for one session only
    const unplannedWorkouts = [unplanned(3)]
    expect(find({ openSessions, unplannedWorkouts })).toEqual([{ kind: 'missed', count: 2 }])
    unplannedWorkouts.push(unplanned(7))
    expect(find({ openSessions, unplannedWorkouts })).toEqual([])
  })

  it('counts a workout once, and only one like the session', () => {
    const openSessions = [7, 6, 5].map((days) => session(days, { type: 'Run' }))
    const missed = (workout: object) => {
      const [alert] = find({ openSessions, unplannedWorkouts: [unplanned(6, workout)] })
      return alert?.kind === 'missed' ? alert.count : 0
    }
    expect(missed({ type: 'Swim', durationSec: 600, tss: 8 })).toBe(3)
    expect(missed({ type: 'Swim', durationSec: 5400, tss: null, trainingLoad: 60 })).toBe(2)
    expect(missed({ type: 'TrailRun', durationSec: 2400, tss: 30 })).toBe(2)
  })

  it('counts a workout for the other session of its day first', () => {
    const openSessions = [
      session(2, { type: 'Run', tss: 30 }),
      session(3, { type: 'Run' }),
      session(5)
    ]
    const unplannedWorkouts = [unplanned(2, { type: 'Run', tss: 30 })]
    expect(find({ openSessions, unplannedWorkouts })).toEqual([{ kind: 'missed', count: 2 }])
  })

  it('takes a session as done only by a workout of its sport on its day', () => {
    const run = session(0, { type: 'Run' })
    expect(sessionsDoneUnlinked([run], [unplanned(0, { type: 'Swim' })])).toEqual([])
    expect(sessionsDoneUnlinked([run], [unplanned(1, { type: 'Run' })])).toEqual([])
    expect(sessionsDoneUnlinked([run], [unplanned(0, { type: 'Run' })])).toEqual([run])
  })

  it('does not compare the two HRV measures with each other', () => {
    const wellness = nights(() => ({ hrvSdnn: 90 }), [{ hrv: 40 }, { hrv: 40 }, { hrv: 40 }])
    expect(find({ wellness })).toEqual([])
  })

  it('warns after three short nights, but not athletes who always sleep little', () => {
    const short = [{ sleepHours: 5 }, { sleepSecs: 5.5 * 3600 }, { sleepHours: 5 }]
    expect(find({ wellness: nights(() => ({ sleepHours: 7.5 }), short) })).toEqual([
      { kind: 'sleep', hours: 5.2 }
    ])
    expect(find({ wellness: nights(() => ({ sleepHours: 5.5 }), short) })).toEqual([])
    // A 0 is a night without sleep only when the athlete entered it (CW-1588)
    const withZero = (source: string) => [
      { sleepHours: 5 },
      { sleepHours: 0, history: [{ source, changes: { sleepHours: { old: null, new: 0 } } }] },
      { sleepHours: 4 }
    ]
    expect(find({ wellness: nights(() => ({ sleepHours: 7.5 }), withZero('manual')) })).toEqual([
      { kind: 'sleep', hours: 3 }
    ])
    expect(find({ wellness: nights(() => ({ sleepHours: 7.5 }), withZero('garmin')) })).toEqual([])
  })

  it('warns about two missed key sessions', () => {
    const openSessions = [session(2), session(4)]
    expect(find({ openSessions })).toEqual([{ kind: 'missed', count: 2 }])
    expect(find({ openSessions: [session(2)] })).toEqual([])
    expect(find({ openSessions: [session(2), session(4, { tss: 30 })] })).toEqual([])
    expect(find({ openSessions: [session(2), session(4, { type: 'Rest' })] })).toEqual([])
  })

  it('counts every missed session, also two of the same day', () => {
    const openSessions = [session(2), session(2, { tss: 80 }), session(4, { tss: 85 })]
    expect(find({ openSessions })).toEqual([{ kind: 'missed', count: 3 }])
    expect(find({ openSessions: openSessions.slice(0, 2) })).toEqual([])
  })

  it('does not blame athletes who trained that day, stopped, or were ill or away', () => {
    const openSessions = [session(2), session(4)]
    expect(find({ openSessions, unplannedWorkouts: [unplanned(2)] })).toEqual([])
    expect(find({ openSessions, trainedDays: new Set() })).toEqual([])
    expect(find({ openSessions, daysOff: new Set(['2026-06-12']) })).toEqual([])
    for (const day of [
      { tags: 'Sick' },
      { tags: 'legs, illness' },
      { tags: 'Holiday' },
      { injury: 'INJURED' }
    ]) {
      expect(find({ openSessions, wellness: [night({ date: daysAgo(3), ...day })] })).toEqual([])
    }
    // "chill" is not "ill"
    const wellness = [night({ date: daysAgo(3), tags: 'chill' })]
    expect(find({ openSessions, wellness })).toHaveLength(1)
  })
})

describe('coach notices', () => {
  it.each(UI_LOCALES)('fills in every text in %s', (locale) => {
    const notices = [
      { kind: 'weekly' },
      { kind: 'load', percent: 60 },
      { kind: 'hrv' },
      { kind: 'sleep', hours: 5.2 },
      { kind: 'missed', count: 2 }
    ] as const
    for (const notice of notices) {
      const { title, message } = coachNotice(locale, notice)
      expect(title + message).not.toMatch(/[{}]|undefined|NaN/)
    }
  })

  it('formats numbers for the language and falls back to English', () => {
    expect(coachNotice('de', { kind: 'sleep', hours: 5.2 }).message).toContain('5,2 Stunden')
    expect(coachNotice(null, { kind: 'missed', count: 2 }).title).toBe('2 key sessions missed')
  })
})

describe('isUnwellDay', () => {
  it.each([
    'SICK',
    'INJURED',
    '3',
    '4',
    'knee pain',
    'Zerrung',
    'Knieschmerzen',
    'nose bleed',
    'not healed',
    'not recovered from injury',
    'No running, calf is torn',
    'no change, still hurts',
    'nicht verheilt',
    'non riesco a correre'
  ])('reads the injury "%s"', (injury) => {
    expect(isUnwellDay({ tags: null, injury })).toBe(true)
  })
  it.each([
    null,
    '',
    ' ',
    'HEALTHY',
    'none',
    'No',
    '-',
    '0',
    '1',
    '2',
    'No injury',
    'Not injured',
    'keine',
    'Aucune blessure',
    'nincs',
    'ninguna',
    'None.',
    'nothing to report',
    'no issues today',
    'No pain',
    'keine Verletzung',
    'nincs sérülés',
    'nincs sérülésem',
    'нет травм',
    '特になし',
    '没有受伤',
    'нет',
    'なし'
  ])('reads "%s" as no injury', (injury) => {
    expect(isUnwellDay({ tags: null, injury })).toBe(false)
  })
})
