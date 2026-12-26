import { describe, expect, it } from 'vitest'
import {
  evaluateFitbitRecoveryAlert,
  getCanonicalWellnessStress,
  hasFitbitHrv
} from '../../../../server/utils/wellness'
import { formatSleepQuality } from '../../../../shared/sleep-quality'

describe('evaluateFitbitRecoveryAlert', () => {
  it('triggers alert when fitbit has low HRV, poor sleep, and high ATL', () => {
    const result = evaluateFitbitRecoveryAlert({
      lastSource: 'fitbit',
      hrv: 40,
      sleepHours: 6.1,
      sleepQuality: 68,
      atl: 102,
      recentHrvValues: [52, 50, 49, 51, 53, 50]
    })

    expect(result.isFitbit).toBe(true)
    expect(result.lowHrv).toBe(true)
    expect(result.poorSleep).toBe(true)
    expect(result.highAtl).toBe(true)
    expect(result.triggered).toBe(true)
    expect(result.summary).toContain('FITBIT RECOVERY ALERT')
  })

  it('does not trigger alert for non-fitbit sources', () => {
    const result = evaluateFitbitRecoveryAlert({
      lastSource: 'whoop',
      hrv: 25,
      sleepHours: 5,
      sleepQuality: 60,
      atl: 110,
      recentHrvValues: [50, 50, 50, 50, 50]
    })

    expect(result.isFitbit).toBe(false)
    expect(result.triggered).toBe(false)
    expect(result.summary).toContain('not evaluated')
  })

  it('ignores non-subjective Garmin stress for coach subjective-stress prompts', () => {
    expect(
      getCanonicalWellnessStress({
        stress: 10,
        lastSource: 'garmin',
        rawJson: {
          averageStressLevel: 29
        }
      })
    ).toBeNull()
  })

  it('maps Intervals categorical stress from raw payload into the 1-10 prompt scale', () => {
    expect(
      getCanonicalWellnessStress({
        stress: 10,
        lastSource: 'intervals',
        rawJson: {
          stress: 2
        }
      })
    ).toBe(4)
  })
})

it('keeps a stress correction when Garmin later updates HRV', async () => {
  const { getCanonicalWellnessStress } = await import('../../../../server/utils/wellness')
  const day = {
    stress: 9,
    lastSource: 'garmin',
    history: [
      { source: 'manual_edit', changes: { stress: { old: null, new: 9 } } },
      { source: 'garmin', changes: { hrv: { old: 60, new: 63 } } }
    ]
  }
  expect(getCanonicalWellnessStress(day)).toBe(9)
})

describe('hasFitbitHrv', () => {
  const created = { source: 'fitbit', changes: 'created' }
  const lowNight = { hrv: 30, sleepHours: 5, atl: 100 }

  it.each([
    ['a comment', { source: 'manual_edit', changes: { comments: { old: null, new: 'Tired' } } }],
    ['a corrected HRV', { source: 'manual_edit', changes: { hrv: { old: 28, new: 30 } } }],
    ['the weight of a scale', { source: 'withings', changes: { weight: { old: null, new: 70 } } }]
  ])('still warns after %s', (_, entry) => {
    const alert = evaluateFitbitRecoveryAlert({
      ...lowNight,
      lastSource: entry.source,
      history: [created, entry]
    })
    expect(alert.triggered).toBe(true)
  })

  it('follows the device that measured the HRV last', () => {
    const history = [created, { source: 'garmin', changes: { hrv: { old: 30, new: 45 } } }]
    expect(hasFitbitHrv({ history, lastSource: 'fitbit' })).toBe(false)
    expect(hasFitbitHrv({ history: null, lastSource: 'garmin' })).toBe(false)
  })

  it('counts any trace of Fitbit when nothing tells who measured the HRV', () => {
    const entered = { source: 'manual_edit', changes: { hrv: { old: null, new: 30 } } }
    const sleep = { source: 'fitbit', changes: { sleepSecs: { old: null, new: 18000 } } }
    const scale = { source: 'withings', changes: 'created' }
    expect(hasFitbitHrv({ history: [scale, entered] })).toBe(false)
    expect(hasFitbitHrv({ history: [scale, entered, sleep] })).toBe(true)
    expect(hasFitbitHrv({ lastSource: 'manual_edit', rawJson: { hrvSummary: {} } })).toBe(true)
  })
})

it.each([
  ['fitbit', 10, false],
  ['fitbit', 7, true],
  ['fitbit', 92, false],
  ['fitbit', 70, true],
  ['manual_edit', 7, false],
  ['manual_edit', 4, true],
  ['intervals', 7, false]
])('reads a sleep quality from %s of %i on its own scale', (source, sleepQuality, poorSleep) => {
  const history = [
    { source: 'fitbit', changes: 'created' },
    { source, changes: { sleepQuality: { old: null, new: sleepQuality } } },
    { source: 'fitbit', changes: { hrv: { old: null, new: 40 } } }
  ]
  const alert = evaluateFitbitRecoveryAlert({ lastSource: 'fitbit', history, sleepQuality })
  expect(alert.poorSleep).toBe(poorSleep)
  expect(formatSleepQuality(sleepQuality)).toBe(
    sleepQuality > 10 ? `${sleepQuality}%` : `${sleepQuality}/10`
  )
})
