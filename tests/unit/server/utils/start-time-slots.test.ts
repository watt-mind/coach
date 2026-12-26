import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../../server/utils/db', () => ({ prisma: {} }))

const { createStartTimePicker } = await import('../../../../server/utils/start-time-slots')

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
  booked = [] as any[]
) => createStartTimePicker({ availability: [{ dayOfWeek: 2, slots }], defaultStartTime, booked })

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

  it('never starts a session after midnight', () => {
    const pick = picker([slot('23:00', 180)], null, [
      { date, startTime: '23:00', durationSec: 3600 }
    ])
    expect(pick(date, 'Run', 3600)).toBe('23:00')
  })

  it('does not let the default run into a workout that comes after it', () => {
    const pick = picker([slot('06:00', 240)], '06:00', [
      { date, startTime: '07:00', durationSec: 3600 }
    ])
    expect(pick(date, 'Run', 7200)).toBe('08:00')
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

  it('goes around a workout already booked at the requested time', () => {
    const pick = picker([], '07:00', [{ date, startTime: '18:00', durationSec: 3600 }])
    expect(pick(date, 'Ride', 3600, null, 'evening')).toBe('19:00')
  })
})
