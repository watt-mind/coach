import { describe, expect, it } from 'vitest'
import { buildPlanAdherencePrompt } from '../../../trigger/analyze-plan-adherence'

describe('buildPlanAdherencePrompt', () => {
  it('uses detected intervals when synced intervals are missing', () => {
    const prompt = buildPlanAdherencePrompt(
      {
        durationSec: 3606,
        tss: 41,
        averageWatts: 129,
        averageCadence: 85,
        normalizedPower: 135,
        averageHr: 126,
        ftp: 212,
        user: {
          ftp: 212,
          language: 'English'
        },
        streams: {
          time: Array.from({ length: 3609 }, (_, i) => i),
          watts: [
            ...Array.from({ length: 1200 }, () => 127),
            ...Array.from({ length: 480 }, () => 153),
            ...Array.from({ length: 120 }, () => 113),
            ...Array.from({ length: 480 }, () => 153),
            ...Array.from({ length: 120 }, () => 113),
            ...Array.from({ length: 480 }, () => 153),
            ...Array.from({ length: 729 }, () => 89)
          ],
          heartrate: Array.from({ length: 3609 }, () => 126),
          cadence: [
            ...Array.from({ length: 1200 }, () => 90),
            ...Array.from({ length: 480 }, () => 92),
            ...Array.from({ length: 120 }, () => 80),
            ...Array.from({ length: 480 }, () => 92),
            ...Array.from({ length: 120 }, () => 80),
            ...Array.from({ length: 480 }, () => 92),
            ...Array.from({ length: 729 }, () => 75)
          ]
        },
        rawJson: {}
      },
      {
        title: 'Baseline Soloist & Cadence',
        type: 'Ride',
        durationSec: 3600,
        structuredWorkout: {
          steps: [
            {
              type: 'Warmup',
              duration: 1200,
              power: { range: { start: 0.5, end: 0.7 }, unit: 'percentFtp' },
              cadence: 90
            },
            {
              reps: 3,
              steps: [
                {
                  type: 'Active',
                  duration: 480,
                  power: { value: 0.72, unit: 'percentFtp' },
                  cadence: 92
                },
                {
                  type: 'Rest',
                  duration: 120,
                  power: { value: 0.52, unit: 'percentFtp' },
                  cadence: 80
                }
              ]
            },
            {
              type: 'Cooldown',
              duration: 600,
              power: { range: { start: 0.5, end: 0.3 }, unit: 'percentFtp' },
              cadence: 75,
              ramp: true
            }
          ]
        }
      }
    )

    expect(prompt).toContain(
      'Source: stream-detected intervals (fallback because synced interval blocks were missing or weak)'
    )
    expect(prompt).toContain('Int 2:')
    expect(prompt).toContain('| WORK | 153W |')
    expect(prompt).toContain('cadence 92rpm')
    expect(prompt).toContain('| 92rpm |')
    expect(prompt).toContain('Cadence Hit Rate:')
    expect(prompt).not.toContain('ACTUAL INTERVALS:\n      - Source: none\n      N/A')
    expect(prompt).toContain(
      'If actual intervals come from stream-detected fallback, treat them as the best available execution evidence'
    )
  })
})

describe('buildPlanAdherencePrompt run cadence', () => {
  it('writes a one-leg run cadence in steps per minute', () => {
    const prompt = buildPlanAdherencePrompt(
      { type: 'Run', durationSec: 1800, averageCadence: 83, user: {}, rawJson: {} },
      { title: 'Easy Run', type: 'Run', durationSec: 1800 }
    )

    expect(prompt).toContain('- Avg Cadence: 166spm')
  })
})

describe('buildPlanAdherencePrompt strength', () => {
  const plan = {
    title: 'Squats',
    type: 'WeightTraining',
    durationSec: 1800,
    structuredWorkout: {
      blocks: [
        {
          type: 'superset',
          title: 'Main',
          steps: [
            {
              name: 'Squat',
              prescriptionMode: 'reps',
              loadMode: 'weight_lb',
              setRows: [1, 2, 3].map(() => ({ value: '5', loadValue: '175' }))
            }
          ]
        }
      ]
    }
  }
  const promptFor = (exercises: any[]) =>
    buildPlanAdherencePrompt(
      { type: 'WeightTraining', durationSec: 1800, user: {}, rawJson: {}, exercises },
      plan
    )
  const squats = (...sets: any[]) => [{ exercise: { title: 'Squat (Barbell)' }, sets }]

  it('shows the prescribed and the completed sets in one unit', () => {
    const prompt = promptFor(
      squats(
        { reps: 5, weight: 40, weightUnit: 'kg', type: 'WARMUP' },
        { reps: 5, weight: 80, weightUnit: 'kg', rpe: 8, type: 'NORMAL' },
        { reps: 8, weight: -25, weightUnit: 'lb', type: 'NORMAL' }
      )
    )

    expect(prompt).toContain('superset: one set of each exercise in turn')
    expect(prompt).toContain('3 sets x 5 reps @ 175 lb (79.4 kg)')
    expect(prompt).toContain('- **Squat (Barbell)**')
    expect(prompt).toContain('Set 1 [WARMUP]: 5 reps, @ 40 kg')
    expect(prompt).toContain('Set 2: 5 reps, @ 80 kg, RPE 8')
    expect(prompt).toContain('Set 3: 8 reps, @ -25 lb (-11.3 kg)')
    expect(prompt).not.toContain('no structured steps')
  })
})

it('does not double the steps of a walk-heavy Garmin run', () => {
  const run = { type: 'Run', durationSec: 3600, source: 'garmin', averageCadence: 110, user: {} }
  const plan = { type: 'Run', durationSec: 3600 }
  expect(buildPlanAdherencePrompt(run, plan)).toContain('- Avg Cadence: 110spm')
})

describe('buildPlanAdherencePrompt after an FTP change', () => {
  const plan = {
    type: 'Ride',
    lastGenerationSettingsSnapshot: { thresholds: { ftp: 200 } },
    structuredWorkout: {
      steps: [
        {
          type: 'Active',
          name: 'Tempo',
          durationSeconds: 1200,
          power: { value: 0.8, units: '%' }
        }
      ]
    }
  }

  it('compares with the watts that the export of the plan prescribed', () => {
    const prompt = buildPlanAdherencePrompt(
      { type: 'Ride', ftp: 250, source: 'garmin', user: {} },
      plan,
      {
        ftp: 250
      }
    )
    expect(prompt).toContain('160W')
    expect(prompt).not.toContain('200W')
    expect(prompt).toContain('power targets were set with an FTP of 200 W')
    expect(prompt).toContain('**FTP**: 250 W')
  })
})
