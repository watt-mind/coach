import { describe, expect, it } from 'vitest'
import { energyScaleFloor, toEnergyDay } from '../../../app/utils/energy-strip'

const HOUR = 60 * 60 * 1000

/** A point every hour, from midnight to the next midnight. */
const day = (hours: number, levelAt: (hour: number) => number, clock = (hour: number) => hour) =>
  Array.from({ length: hours + 1 }, (_, hour) => ({
    dateKey: '2026-12-26',
    timestamp: hour * HOUR,
    time: hour === hours ? '00:00' : `${String(clock(hour)).padStart(2, '0')}:00`,
    level: levelAt(hour)
  }))

describe('energy of a day in the calendar', () => {
  it('finds the lowest point and draws up to the next midnight', () => {
    const energy = toEnergyDay(day(24, (hour) => (hour === 12 ? 62 : 95)))!
    expect(energy.lowest).toMatchObject({ x: 50, level: 62, time: '12:00' })
    expect(energy.points.at(-1)).toMatchObject({ x: 100, level: 95 })
  })

  it.each([
    [23, (hour: number) => (hour < 2 ? hour : hour + 1)],
    [25, (hour: number) => (hour < 3 ? hour : hour - 1)]
  ])('fills a day of %i hours', (hours, clock) => {
    const { points } = toEnergyDay(day(hours, () => 80, clock))!
    expect(points[0]!.x).toBe(0)
    expect(points.at(-1)!.x).toBe(100)
    expect(points.every((point, index) => index === 0 || point.x > points[index - 1]!.x)).toBe(true)
  })

  it('never names the closing midnight, which reads as the start of the day', () => {
    const energy = toEnergyDay(day(24, (hour) => 90 - hour))!
    expect(energy.lowest).toMatchObject({ level: 67, time: '23:00' })
  })

  it('has nothing for a day without points', () => {
    expect(toEnergyDay([])).toBeNull()
  })

  it('leaves out the lower half unless a day gets there', () => {
    const floor = (...levels: number[]) => energyScaleFloor(levels.map((level) => ({ level })))
    expect(floor()).toBe(50)
    expect(floor(98, 84)).toBe(50)
    expect(floor(98, 56)).toBe(20)
    expect(floor(98, 0)).toBe(0)
  })
})
