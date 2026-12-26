import { describe, expect, it } from 'vitest'
import {
  CURRENT_PRESCRIPTION_MAX_CHARS,
  formatCurrentPrescription
} from '../../../trigger/utils/current-prescription'

describe('formatCurrentPrescription', () => {
  it('writes targets with their units, cadence and swim details', () => {
    const text = formatCurrentPrescription({
      steps: [
        {
          type: 'Warmup',
          durationSeconds: 600,
          power: { range: { start: 0.5, end: 0.7 }, units: '%', ramp: true },
          cadenceRange: { start: 85, end: 95 }
        },
        {
          type: 'Active',
          durationSeconds: 90,
          primaryTarget: 'heartRate',
          heartRate: { value: 0.85, units: 'LTHR' },
          rpe: 7
        },
        {
          type: 'Active',
          distance: 400,
          pace: { range: { start: 4, end: 4 }, rangeMps: { min: 4, max: 4 }, units: 'm/s' }
        },
        { type: 'Active', distance: 100, stroke: 'Free', restSeconds: 20 }
      ]
    })

    expect(text).toContain('- Warmup | 10m | ramp 50 to 70% FTP | cadence 85-95')
    expect(text).toContain('- Active | 1m30s | HR 85% LTHR | RPE 7')
    expect(text).toContain('- Active | 400 m | pace 4.17 /km (4:10/km)')
    expect(text).toContain('- Active | 100 m | Free | rest 20s')
  })

  it('tells the planned length from the estimated one, and keeps the rest of a set', () => {
    const text = formatCurrentPrescription(
      {
        steps: [
          { type: 'Warmup', durationSeconds: 600, distance: 1873, prescribedBy: 'time' },
          {
            reps: 4,
            restSeconds: 30,
            steps: [
              { type: 'Active', durationSeconds: 96, distance: 400, prescribedBy: 'distance' }
            ]
          }
        ]
      },
      'Run'
    )
    expect(text).toBe(
      '- Warmup | 10m\n- 4x Set | rest 30s after each round:\n  - Active | 400 m (about 1m36s)'
    )
  })

  it('writes strength exercises with sets, reps, load and rest', () => {
    const text = formatCurrentPrescription({
      blocks: [
        {
          type: 'single_exercise',
          title: 'Main',
          steps: [
            {
              name: 'Back squat',
              prescriptionMode: 'reps',
              loadMode: 'weight_kg',
              defaultRest: '2 min',
              setRows: [
                { value: '5', loadValue: '100' },
                { value: '5', loadValue: '100' }
              ]
            }
          ]
        }
      ]
    })

    expect(text).toContain('Block "Main" (single_exercise)')
    expect(text).toContain('**Back squat**')
    expect(text).toContain('2 sets x 5 reps @ 100 kg')
    expect(text).toContain('Rest: 2 min')
  })

  it('writes repeated steps once and caps very long workouts', () => {
    const work = { type: 'Active', durationSeconds: 30, rpe: 8 }
    const rest = { type: 'Rest', durationSeconds: 30, rpe: 2 }
    expect(formatCurrentPrescription({ steps: [work, rest, work, rest, work, rest] })).toBe(
      '3 times in a row:\n  - Active | 30s | RPE 8\n  - Rest | 30s | RPE 2'
    )

    const long = Array.from({ length: 250 }, (_, index) => ({
      type: 'Active',
      name: 'A long name of a step '.repeat(3),
      durationSeconds: index + 1,
      power: { value: 200, units: 'w' }
    }))
    const text = formatCurrentPrescription({ steps: [...long, ...long] })
    expect(text.length).toBeLessThanOrEqual(CURRENT_PRESCRIPTION_MAX_CHARS + 100)
    expect(text).toContain('not shown')
    expect(text).toContain('4m10s')
  })
})
