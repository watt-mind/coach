import { describe, expect, it } from 'vitest'
import { UI_LOCALES } from '../../../../shared/ui-locale'
import { coachNotice } from '../../../../server/utils/coach-notices'
import {
  findProactiveAlerts,
  isUnwellDay,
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
    unplannedDays: new Set(),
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
    const unplannedDays = new Set(['2026-06-12'])
    expect(find({ openSessions, unplannedDays })).toEqual([{ kind: 'missed', count: 2 }])
    unplannedDays.add('2026-06-08')
    expect(find({ openSessions, unplannedDays })).toEqual([])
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
  })

  it('warns about two missed key sessions', () => {
    const openSessions = [session(2), session(4)]
    expect(find({ openSessions })).toEqual([{ kind: 'missed', count: 2 }])
    expect(find({ openSessions: [session(2)] })).toEqual([])
    expect(find({ openSessions: [session(2), session(4, { tss: 30 })] })).toEqual([])
    expect(find({ openSessions: [session(2), session(4, { type: 'Rest' })] })).toEqual([])
  })

  it('does not blame athletes who trained that day, stopped, or were ill or away', () => {
    const openSessions = [session(2), session(4)]
    expect(find({ openSessions, trainedDays: new Set(['2026-06-13']) })).toEqual([])
    expect(find({ openSessions, trainedDays: new Set() })).toEqual([])
    expect(find({ openSessions, daysOff: new Set(['2026-06-12']) })).toEqual([])
    for (const day of [{ tags: 'Sick' }, { tags: 'legs, illness' }, { injury: 'INJURED' }]) {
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
  it.each(['SICK', 'INJURED', '3', '4', 'knee pain', 'Zerrung', 'Knieschmerzen', 'nose bleed'])(
    'reads the injury "%s"',
    (injury) => {
      expect(isUnwellDay({ tags: null, injury })).toBe(true)
    }
  )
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
    'нет',
    'なし'
  ])('reads "%s" as no injury', (injury) => {
    expect(isUnwellDay({ tags: null, injury })).toBe(false)
  })
})
