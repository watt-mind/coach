import { describe, expect, it } from 'vitest'
import {
  sanitizePublicPlanWorkout,
  sanitizeSharedTrainingPlan
} from '../../../../server/utils/share-response'
import { resolveWorkoutChartSportSettings } from '../../../../app/utils/workoutChartContext'

const snapshot = {
  power: {
    ranges: [
      { min: 0, max: 140 },
      { min: 141, max: 190 }
    ],
    thresholdWatts: 250
  },
  heartRate: { ranges: [{ min: 0, max: 130 }], thresholdBpm: 170 },
  pace: { ranges: [{ min: 2, max: 3 }], thresholdMps: 4 }
}

const workout = (steps: object[], extra: object = {}) => ({
  id: 'w',
  type: 'Ride',
  structuredWorkout: { steps, zoneProfileSnapshot: snapshot, loadRating: { tss: 1, refs: {} } },
  ...extra
})

const METRIC_KEYS = {
  power: ['ftp', 'powerZones'],
  hr: ['lthr', 'hrZones'],
  pace: ['thresholdPace', 'paceZones']
} as const

/** What the chart draws a metric with. */
const drawn = (shown: any, structure: object, settings: any, metric: keyof typeof METRIC_KEYS) => {
  const resolved: any = resolveWorkoutChartSportSettings(
    { ...shown, structuredWorkout: structure },
    settings
  )
  return METRIC_KEYS[metric].map((key) => resolved[key])
}

describe('a public plan workout without the captured zones', () => {
  // `before` is what was sent next to the stored zones.
  it.each([
    ['watt targets', 'power', { ftp: 250 }, workout([{ power: { value: 200, units: 'w' } }])],
    ['zone targets', 'power', { ftp: 250 }, workout([{ power: { value: 2, units: 'zone' } }])],
    ['completed', 'power', null, workout([{ power: { value: 0.8 } }], { completed: true })],
    ['bpm targets', 'hr', { lthr: 170 }, workout([{ heartRate: { value: 150, units: 'bpm' } }])],
    ['pace', 'pace', { thresholdPace: 4 }, workout([{ pace: { value: 1, units: 'pace' } }])]
  ] as const)('is drawn as with them: %s', (_name, metric, before, source) => {
    const shown = sanitizePublicPlanWorkout(source) as any

    expect(shown.structuredWorkout).not.toHaveProperty('zoneProfileSnapshot')
    expect(shown.structuredWorkout).not.toHaveProperty('loadRating')
    expect(drawn(shown, shown.structuredWorkout, shown.chartThresholds, metric)).toEqual(
      drawn(shown, source.structuredWorkout, before, metric)
    )
  })

  it('sends only the zones of the metrics that the steps use', () => {
    const shown = sanitizePublicPlanWorkout(workout([{ power: { value: 200, units: 'w' } }])) as any

    expect(shown.chartThresholds).toEqual({ ftp: 250, powerZones: snapshot.power.ranges })
  })

  it('sends neither for targets relative to the threshold', () => {
    const shown = sanitizePublicPlanWorkout(workout([{ power: { value: 0.8 } }]))

    expect(shown).not.toHaveProperty('chartThresholds')
  })

  it('does not draw running power against a captured cycling FTP', () => {
    const run = (profile: object, extra: object = {}) =>
      sanitizePublicPlanWorkout(
        workout([{ power: { value: 200, units: 'w' } }], {
          type: 'Run',
          lastGenerationSettingsSnapshot: { thresholds: { ftp: 250 }, profile },
          ...extra
        })
      ) as any

    expect(run({ isDefault: true, types: [] }).chartThresholds?.ftp).toBeUndefined()
    const done = { completed: true }
    expect(run({ isDefault: true, types: [] }, done).chartThresholds?.ftp).toBeUndefined()
    expect(run({ isDefault: false, types: ['Run'] }).chartThresholds?.ftp).toBe(250)
  })

  it('sends them with a shared plan too', () => {
    const shown: any = sanitizeSharedTrainingPlan({
      blocks: [{ weeks: [{ workouts: [workout([{ pace: { value: 3, units: 'm/s' } }])] }] }]
    })

    expect(shown.blocks[0].weeks[0].workouts[0].chartThresholds).toEqual({
      thresholdPace: 4,
      paceZones: snapshot.pace.ranges
    })
  })
})
