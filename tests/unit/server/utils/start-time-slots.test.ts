import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../../server/utils/db', () => ({ prisma: {} }))

const { createStartTimePicker, findStartTime } =
  await import('../../../../server/utils/start-time-slots')

// A Tuesday
const date = new Date('2027-01-05T00:00:00Z')
const slot = (startTime: string, duration: number | string, activityTypes: string[] = []) => ({
  startTime,
  duration,
  activityTypes
})
const picker = (
  slots: unknown[],
  defaultStartTime: string | null = '07:00',
  booked = [] as any[],
  now = '2027-01-01T12:00:00Z'
) =>
  createStartTimePicker({
    availability: [{ dayOfWeek: 2, slots }],
    defaultStartTime,
    booked,
    timezone: 'Europe/Budapest',
    now: new Date(now)
  })

describe('start times from availability (CW-1381)', () => {
  it.each([
    ['the default inside a slot', [slot('06:00', 120)], 60, '07:00'],
    ['the only slot', [slot('18:00', 60)], 60, '18:00'],
    ['the first slot long enough', [slot('20:00', 90), slot('12:00', 30)], 60, '20:00'],
    ['the longest slot', [slot('12:00', 30), slot('18:00', '45')], 60, '18:00'],
    ['the default without slots', [], 60, '07:00']
  ])('takes %s', (_name, slots, minutes, expected) => {
    expect(picker(slots)(date, 'Run', minutes * 60)).toBe(expected)
  })

  it.each([
    ['the start of the slot when the default is too late in it', [slot('17:00', 90)], 90, '17:00'],
    ['the slot start when the default is too late for any', [slot('17:00', 90)], 120, '17:00'],
    ['a slot that runs past midnight', [slot('23:00', 180)], 60, '23:00'],
    [
      'the slot for the sport',
      [slot('07:00', 90, ['Gym']), slot('12:00', 90, ['Run'])],
      60,
      '12:00'
    ],
    ['any slot when none is for the sport', [slot('12:00', 90, ['Swim'])], 60, '12:00']
  ])('takes %s', (_name, slots, minutes, expected) => {
    expect(picker(slots, '18:00')(date, 'Run', minutes * 60)).toBe(expected)
  })

  it('reads strength slots under both of their names', () => {
    const slots = [slot('07:00', 60, ['Run']), slot('18:00', 60, ['Gym'])]
    expect(picker(slots)(date, 'WeightTraining', 3600)).toBe('18:00')
  })

  it('starts before a session that ends the day, not after midnight or at the same time', () => {
    const pick = picker([slot('23:00', 180)], null, [
      { date, startTime: '23:00', durationSec: 3600 }
    ])
    expect(pick(date, 'Run', 3600)).toBe('22:00')
  })

  it('does not let the default run into a workout that comes after it', () => {
    const pick = picker([slot('06:00', 240)], '06:00', [
      { date, startTime: '07:00', durationSec: 3600 }
    ])
    expect(pick(date, 'Run', 7200)).toBe('08:00')
  })

  it.each([
    ['right after the only slot when it is taken', [slot('07:00', 60)], ['07:00'], '08:00'],
    [
      'before it when the time after it is taken too',
      [slot('07:00', 60)],
      ['07:00', '08:00'],
      '06:00'
    ],
    [
      'in the slot of another sport',
      [slot('07:00', 60), slot('18:00', 60, ['Swim'])],
      ['07:00'],
      '18:00'
    ],
    ['before a workout that a short slot runs into', [slot('07:00', 30)], ['07:30'], '06:30']
  ])('starts %s (CW-1516)', (_name, slots, taken, expected) => {
    const booked = taken.map((startTime) => ({ date, startTime, durationSec: 3600 }))
    expect(picker(slots, null, booked)(date, 'Run', 3600)).toBe(expected)
  })

  it('keeps sessions apart at the default time without any slots', () => {
    const pick = picker([], '07:00')
    expect(pick(date, 'Run', 3600)).toBe('07:00')
    expect(pick(date, 'Gym', 3600)).toBe('08:00')
  })

  it('leaves a free minute for a workout without a duration', () => {
    const pick = picker([], '18:00', [{ date, startTime: '18:00', durationSec: 3600 }])
    expect(pick(date, 'Run', null)).toBe('17:59')
  })

  it('reserves the final partial minute of a structured workout', () => {
    const pick = picker([slot('07:00', 150)], '07:00', [
      { date, startTime: '07:00', durationSec: 3615 }
    ])
    expect(pick(date, 'Run', 3600)).toBe('08:01')
  })

  it('takes a slot without a default, and none on a rest day', () => {
    expect(picker([slot('18:00', 60)], null)(date, 'Run', 3600)).toBe('18:00')
    expect(picker([slot('18:00', 60)])(date, 'Rest', 0)).toBeNull()
  })

  it('keeps two sessions of a day apart, in a second slot or in the same one', () => {
    const two = picker([slot('07:00', 60), slot('18:00', 60)])
    expect([two(date, 'Run', 3600), two(date, 'Gym', 3600)]).toEqual(['07:00', '18:00'])

    const long = picker([slot('18:00', 180)], '18:00')
    expect([long(date, 'Run', 3600), long(date, 'Gym', 3600)]).toEqual(['18:00', '19:00'])
  })

  it('goes around a workout that is already on the day, and keeps an explicit time', () => {
    const pick = picker([slot('18:00', 120)], '18:00', [
      { date, startTime: '18:00', durationSec: 3600 }
    ])
    expect(pick(date, 'Run', 3600)).toBe('19:00')
    expect(pick(date, 'Run', 3600, '05:30')).toBe('05:30')
  })

  it.each([
    ['the slot at that time', [slot('07:00', 60), slot('18:00', 60)], '07:00', '18:00'],
    ['its part of a long slot', [slot('06:00', 900)], '07:00', '17:00'],
    ['the default inside it', [slot('06:00', 900)], '19:00', '19:00'],
    ['the usual time without a slot then', [slot('07:00', 60)], '07:00', '18:00'],
    ['the usual time without any slots', [], '07:00', '18:00']
  ])('gives a requested evening %s', (_name, slots, defaultTime, expected) => {
    expect(picker(slots, defaultTime)(date, 'Ride', 3600, null, 'evening')).toBe(expected)
  })

  it('does not take a later default for a requested morning', () => {
    expect(picker([slot('06:00', 900)], '18:00')(date, 'Ride', 3600, null, 'morning')).toBe('06:00')
  })

  it('stays in the requested time of day when its slot is taken (CW-1525)', () => {
    const booked = [{ date, startTime: '17:00', durationSec: 7200 }]
    const pick = picker([slot('17:00', 120)], null, booked)
    expect(pick(date, 'Ride', 3600, null, 'evening')).toBe('19:00')
  })

  it.each([
    ['a day with slots', [slot('21:00', 180)], null],
    ['a day without slots', [], '21:00']
  ])(
    'gives no time rather than one that overlaps, on %s (CW-1525)',
    (_name, slots, defaultTime) => {
      const booked = [{ date, startTime: '21:00', durationSec: 10800 }]
      // 20:30 in Budapest
      const pick = picker(slots, defaultTime, booked, '2027-01-05T19:30:00Z')
      expect(pick(date, 'Run', 3600)).toBeNull()
    }
  )

  it('goes around a workout already booked at the requested time', () => {
    const pick = picker([], '07:00', [{ date, startTime: '18:00', durationSec: 3600 }])
    expect(pick(date, 'Ride', 3600, null, 'evening')).toBe('19:00')
  })
})

describe('start times without slots and for today (CW-1521)', () => {
  const at18 = { date, startTime: '18:00', durationSec: 3600 }

  it('goes around a workout at the default time on a day without slots', () => {
    const pick = picker([], '18:00', [at18])
    expect([pick(date, 'Run', 2700), pick(date, 'Run', 2700)]).toEqual(['17:15', '19:00'])
    expect(picker([], '16:00', [at18])(date, 'Run', 3600)).toBe('16:00')
  })

  it.each([{ type: 'Note' }, { category: 'Note' }, { completionStatus: 'SKIPPED' }])(
    'keeps the default time next to %o',
    (fields) => {
      expect(picker([], '18:00', [{ ...at18, ...fields }])(date, 'Run', 3600)).toBe('18:00')
    }
  )

  // Budapest is one hour ahead of UTC
  it.each([
    ['a default that is still ahead', [], '19:00', '17:00', 60, '19:00'],
    ['now instead of a default that is over', [], '07:00', '17:01', 60, '18:05'],
    ['no time when the day is too short', [], '07:00', '22:30', 60, null],
    ['a later slot', [slot('07:00', 60), slot('19:00', 60)], '07:00', '17:00', 60, '19:00'],
    ['the rest of a slot', [slot('17:00', 180)], '17:00', '17:00', 60, '18:00'],
    ['no time in a slot that ends with the day', [slot('21:00', 180)], null, '22:30', 60, null],
    ['the late default time of the athlete', [], '23:30', '22:10', 60, '23:30'],
    [
      'no time in a later slot that runs past midnight',
      [slot('23:00', 60)],
      null,
      '21:10',
      90,
      null
    ]
  ])('takes %s', (_name, slots, defaultTime, now, minutes, expected) => {
    const pick = picker(slots, defaultTime, [], `2027-01-05T${now}:00Z`)
    expect(pick(date, 'Run', minutes * 60)).toBe(expected)
  })

  it('keeps the late default time also when it is the next start there is', () => {
    expect(picker([], '23:30', [], '2027-01-05T23:27:00Z')(date, 'Run', 3600)).toBe('23:30')
  })

  it('leaves room for a session that runs past midnight', () => {
    const onDay = (day: number, startTime: string) => ({
      date: new Date(Date.UTC(2027, 0, day)),
      startTime,
      durationSec: 5400
    })
    expect(picker([], '00:30', [onDay(4, '23:30')])(date, 'Run', 2700)).toBe('01:00')
    expect(picker([], '23:00', [onDay(6, '00:15')])(date, 'Run', 5400)).toBe('22:30')
    expect(picker([], '22:00', [onDay(6, '00:15')])(date, 'Run', 5400)).toBe('22:00')
  })

  it('counts a started minute as taken', () => {
    const booked = [{ date, startTime: '07:00', durationSec: 3620 }]
    expect(picker([], '08:00', booked)(date, 'Run', 1800)).not.toBe('08:00')
  })

  it('leaves the other days and explicit times alone', () => {
    const pick = picker([], '07:00', [], '2027-01-05T17:00:00Z')
    expect(pick(new Date('2027-01-06T00:00:00Z'), 'Run', 3600)).toBe('07:00')
    expect(pick(date, 'Run', 3600, '06:00')).toBe('06:00')
  })
})

describe('the start of a session that moves to another day (CW-1455)', () => {
  const run = { type: 'Run', durationSec: 5400, startTime: '06:00' }
  const start = (day: object, earliest = 0, session: Partial<typeof run> | object = {}) =>
    findStartTime([{ dayOfWeek: 2, ...day }], date, { ...run, ...session }, earliest)

  it.each([
    ['a slot of another sport', { slots: [slot('18:00', 120, ['Swim'])] }, 0, undefined],
    ['a slot that is too short', { slots: [slot('18:00', 30)] }, 0, undefined],
    ['a slot with too little time left', { slots: [slot('18:00', 120)] }, 19 * 60, undefined],
    ['a slot that is still ahead', { evening: true, slots: [slot('18:00', 120)] }, 540, '18:00'],
    ['a slot that has begun', { slots: [slot('18:00', 120)] }, 18 * 60 + 12, '18:15'],
    ['its own time in a slot', { slots: [slot('05:30', 180)] }, 0, '06:00'],
    ['its own time in a free morning', { morning: true }, 0, '06:00'],
    ['a free evening', { evening: true }, 0, '18:00'],
    ['a day without time', {}, 0, undefined]
  ])('reads %s', (_name, day, earliest, expected) => {
    expect(start(day, earliest)).toBe(expected)
  })

  it('has room on any day for an athlete without availability, but not in the past', () => {
    const at = (hours: number, startTime: string | null = '06:00') =>
      findStartTime([], date, { ...run, startTime }, hours * 60)
    expect(at(0)).toBe('06:00')
    expect(at(9)).toBe('14:00')
    expect(at(20)).toBe('20:00')
    expect(at(23)).toBeUndefined()
    expect(at(9, null)).toBeNull()
  })

  it('has no time on a day that is missing from the availability', () => {
    expect(findStartTime([{ dayOfWeek: 3, morning: true }], date, run)).toBeUndefined()
  })
})
