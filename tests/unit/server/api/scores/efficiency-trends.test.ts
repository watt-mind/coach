import { describe, expect, it } from 'vitest'
import {
  buildEfficiencyTrendData,
  selectComparableEfforts,
  type EfficiencyWorkout
} from '../../../../../server/utils/efficiency-trends'

describe('buildEfficiencyTrendData', () => {
  it('preserves the full workout timestamp for chart rendering', () => {
    const result = buildEfficiencyTrendData([
      {
        id: '498ad1d7-0db6-4db1-84e2-8eca66b27a78',
        date: '2026-03-12T06:51:00.000Z',
        normalizedPower: 210,
        averageHr: 140,
        rawJson: null
      }
    ])

    expect(result).toEqual([
      expect.objectContaining({
        workoutId: '498ad1d7-0db6-4db1-84e2-8eca66b27a78',
        date: '2026-03-12',
        timestamp: '2026-03-12T06:51:00.000Z',
        efficiencyFactor: 1.5
      })
    ])
  })
})

describe('selectComparableEfforts', () => {
  const effort = (type: string, rest: Partial<EfficiencyWorkout> = {}): EfficiencyWorkout => ({
    date: '2026-12-01T10:00:00Z',
    type,
    durationSec: 3600,
    averageHr: 140,
    ...rest
  })
  const ride = (rest = {}) => effort('Ride', { averageWatts: 200, normalizedPower: 210, ...rest })
  const run = (rest = {}) => effort('Run', { distanceMeters: 10000, elevationGain: 50, ...rest })

  it('never mixes sports, and takes the one with the most comparable sessions', () => {
    const runWithPower = run({ averageWatts: 280 })
    const rides = [ride(), effort('VirtualRide', { averageWatts: 190 })]
    expect(selectComparableEfforts([runWithPower, ...rides])).toEqual({
      sport: 'Ride',
      metric: 'power',
      efforts: rides,
      total: 2
    })
  })

  it('leaves out short sessions and those with large swings in power', () => {
    const even = ride()
    const selected = selectComparableEfforts([
      even,
      ride({ durationSec: 1100 }),
      ride({ normalizedPower: 260 })
    ])
    expect(selected).toMatchObject({ efforts: [even], total: 3 })
  })

  it('measures runs without power by meters per heartbeat, without the hilly ones', () => {
    const flat = run()
    const selected = selectComparableEfforts([flat, run({ elevationGain: 400 })])
    expect(selected).toMatchObject({ sport: 'Run', metric: 'pace', efforts: [flat], total: 2 })
    expect(buildEfficiencyTrendData(selected.efforts, 'pace')[0]).toMatchObject({
      efficiencyFactor: null,
      metersPerBeat: 1.19
    })
  })

  it('does not switch runs to power because of a few with a power meter', () => {
    const selected = selectComparableEfforts([run(), run(), run({ averageWatts: 280 })])
    expect(selected).toMatchObject({ metric: 'pace' })
    expect(selected.efforts).toHaveLength(3)
  })

  it('uses power when every run has it', () => {
    expect(selectComparableEfforts([run({ averageWatts: 280 })]).metric).toBe('power')
  })

  it('leaves an interval run out instead of measuring all runs by pace because of it', () => {
    const steady = [run(), run()].map((w) => ({ ...w, averageWatts: 250, normalizedPower: 255 }))
    const intervals = run({ averageWatts: 220, normalizedPower: 290 })
    expect(selectComparableEfforts([...steady, intervals])).toMatchObject({
      metric: 'power',
      efforts: steady,
      total: 3
    })
  })

  it('counts the spellings of a sport together, and nothing without a sport', () => {
    const watts = { averageWatts: 90 }
    const spellings = ['Handcycle', 'Handcycling', 'hand_cycling'].map((type) =>
      effort(type, watts)
    )
    expect(selectComparableEfforts(spellings)).toMatchObject({ sport: 'Handcycle', total: 3 })
    expect(selectComparableEfforts([{ ...ride(), type: null }]).total).toBe(0)
  })

  it('finds nothing without heart rate, or for other sports without power', () => {
    expect(selectComparableEfforts([ride({ averageHr: null }), effort('Yoga')])).toEqual({
      sport: null,
      metric: null,
      efforts: [],
      total: 0
    })
  })
})
