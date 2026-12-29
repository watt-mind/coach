import { describe, expect, it } from 'vitest'
import {
  buildWorkoutAnalysisData,
  buildWorkoutAnalysisPrompt,
  getAnalysisSectionsGuidance
} from '../../../../../server/utils/services/workout-analysis-prompt'
import { buildWorkoutSummary } from '../../../../../server/utils/gemini'

const prompt = (workout: Record<string, unknown>) =>
  buildWorkoutAnalysisPrompt(
    { id: 'w1', date: new Date('2026-03-01T08:00:00Z'), duration_s: 1800, ...workout } as any,
    'UTC',
    'Supportive',
    undefined,
    { weightUnits: 'Kilograms', distanceUnits: 'Kilometers', language: 'English' } as any
  )

describe('the analysis request per sport', () => {
  it.each(['Swim', 'Walk', 'Rowing', 'NordicSki'])('asks for no pedaling on a %s', (type) => {
    expect(getAnalysisSectionsGuidance(type, true, false)).not.toMatch(/pedal|power application/i)
    expect(prompt({ type })).not.toMatch(/pedal|## Power Metrics/i)
  })

  it('uses the corrected speed and entered load for the analysis', () => {
    const data = buildWorkoutAnalysisData({
      id: 'ride',
      date: new Date(),
      durationSec: 3600,
      distanceMeters: 18000,
      averageSpeed: 8,
      tss: 0,
      manuallyEditedFields: ['tss'],
      trainingLoad: 75
    })
    expect(data).toMatchObject({ avg_speed_ms: 5, tss: 0 })
    expect(data.training_load).toBeUndefined()
    expect(prompt(data)).toContain('TSS: 0')
  })
  it('treats a treadmill session as a run', () => {
    expect(getAnalysisSectionsGuidance('Treadmill', true, false)).toBe(
      getAnalysisSectionsGuidance('Run', true, false)
    )
    expect(prompt({ type: 'Treadmill' })).toContain('running coach')
  })

  it('still asks for pedaling on a ride and gives the power of any sport', () => {
    expect(getAnalysisSectionsGuidance('VirtualRide', true, false)).toMatch(/pedal/i)
    expect(prompt({ type: 'Rowing', avg_power: 180 })).toContain('Average Power: 180W')
  })

  it.each([
    ['Run', false],
    ['Ride', true]
  ])('gives a %s the cycling threshold and power zones: %s', (type, given) => {
    const general = {
      isDefault: true,
      types: [],
      ftp: 250,
      powerZones: [{ name: 'Z2', min: 140, max: 190 }]
    }
    const workout = {
      id: 'w1',
      date: new Date(),
      type,
      source: 'strava',
      ftp: 250,
      averageWatts: 260,
      streams: { powerZoneTimes: [0, 600] }
    }
    const data = buildWorkoutAnalysisData(workout, { sportSettings: general })
    const text = buildWorkoutAnalysisPrompt(data, 'UTC', 'Supportive', general, {} as any)

    expect(Boolean(data.power_zone_times)).toBe(given)
    expect(text.includes('**FTP**: 250 W')).toBe(given)
    expect(text.includes('FTP at time: 250W')).toBe(given)
    expect(text.includes('Z2: 140-190 W')).toBe(given)
  })

  it('leaves out the zone times that were counted from a power channel of zeros', () => {
    const zoneTimes = (watts: number[]) => {
      const streams = { time: [0, 1, 2], watts, powerZoneTimes: [3, 0] }
      const ride = { id: 'w1', date: new Date(), type: 'Ride', durationSec: 3, streams }
      return [
        buildWorkoutAnalysisData(ride).power_zone_times,
        buildWorkoutSummary([ride]).includes('**Power Zones**')
      ]
    }
    expect(zoneTimes([0, 0, 0])).toEqual([undefined, false])
    expect(zoneTimes([0, 90, 0])).toEqual([[3, 0], true])
  })
})
