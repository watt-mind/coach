import { describe, it, expect } from 'vitest'
import { WorkoutConverter } from './workout-converter'

describe('WorkoutConverter', () => {
  describe('toZWO', () => {
    it('exports steady power ranges without converting them into ramps', () => {
      const workout = {
        title: 'Range Ride',
        description: 'Stay in zone',
        steps: [
          {
            type: 'Active',
            durationSeconds: 600,
            power: { range: { start: 1.05, end: 1.2 } },
            name: 'VO2 window'
          }
        ]
      }

      const result = WorkoutConverter.toZWO(workout as any)

      expect(result).toContain('<SteadyState Duration="600" PowerLow="1.05" PowerHigh="1.2"')
      expect(result).not.toContain('<Ramp')
    })

    it('preserves explicit ramp steps in zwo export', () => {
      const workout = {
        title: 'Ramp Ride',
        description: 'Build',
        steps: [
          {
            type: 'Warmup',
            durationSeconds: 300,
            power: { range: { start: 0.4, end: 0.6 }, ramp: true },
            name: 'Build'
          }
        ]
      }

      const result = WorkoutConverter.toZWO(workout as any)

      expect(result).toContain('<Warmup Duration="300" PowerLow="0.4" PowerHigh="0.6"')
      expect(result).not.toContain('<SteadyState Duration="300" PowerLow="0.4" PowerHigh="0.6"')
    })
  })

  describe('toIntervalsICU', () => {
    it('formats Gym exercises correctly with nested bullets', () => {
      const workout = {
        title: 'Strength Session',
        description: 'Gym day',
        steps: [],
        exercises: [
          {
            name: 'Bench Press',
            sets: 3,
            reps: '5',
            weight: '80kg',
            rest: '2m',
            notes: 'Go heavy'
          },
          {
            name: 'Pull-ups',
            sets: 3,
            reps: 'AMRAP',
            notes: 'Strict form'
          }
        ]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)

      // Check first exercise
      expect(result).toContain('- **Bench Press**')
      expect(result).toContain('  - 3 sets x 5 reps @ 80kg')
      expect(result).toContain('  - Rest: 2m')
      expect(result).toContain('  - Note: Go heavy')

      // Check second exercise
      expect(result).toContain('- **Pull-ups**')
      expect(result).toContain('  - 3 sets x AMRAP reps')
      expect(result).toContain('  - Note: Strict form')

      // Check spacing
      const lines = result.split('\n')
      expect(lines.filter((l) => l === '').length).toBeGreaterThan(0)
    })

    it('formats endurance steps correctly', () => {
      const workout = {
        title: 'Ride',
        description: 'Cycling',
        steps: [
          {
            type: 'Warmup',
            durationSeconds: 600,
            power: { range: { start: 0.5, end: 0.7 }, ramp: true },
            name: 'Warmup'
          },
          { type: 'Active', durationSeconds: 1200, power: { value: 0.9 }, name: 'Interval' }
        ]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)

      expect(result).toContain('Warmup')
      expect(result).toContain('- Warmup 10m ramp 50-70%')
      expect(result).toContain('Main Set')
      expect(result).toContain('- Interval 20m 90%')
    })

    it('infers ramps for warmup and cooldown ranges when older data is missing the ramp flag', () => {
      const workout = {
        title: 'Legacy Range Ride',
        steps: [
          {
            type: 'Warmup',
            durationSeconds: 1200,
            power: { range: { start: 0.5, end: 0.65 } },
            name: 'Warmup Ramp'
          },
          {
            type: 'Active',
            durationSeconds: 600,
            power: { range: { start: 0.65, end: 0.75 } },
            name: 'Steady Range'
          },
          {
            type: 'Cooldown',
            durationSeconds: 600,
            power: { range: { start: 0.6, end: 0.5 } },
            name: 'Cooldown'
          }
        ]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)

      expect(result).toContain('- Warmup Ramp 20m ramp 50-65%')
      expect(result).toContain('- Steady Range 10m 65-75%')
      expect(result).toContain('- Cooldown 10m ramp 60-50%')
    })

    it('exports cooldown ramps descending even when stored range is increasing', () => {
      const workout = {
        title: 'Run Cooldown',
        type: 'Run',
        sportSettings: {
          targetPolicy: {
            primaryMetric: 'power',
            fallbackOrder: ['power', 'heartRate', 'pace', 'rpe'],
            strictPrimary: true,
            allowMixedTargetsPerStep: false
          }
        },
        steps: [
          {
            type: 'Cooldown',
            durationSeconds: 300,
            power: { range: { start: 0.5, end: 0.59 }, ramp: true, units: '%' },
            name: 'Cool-down Jog'
          }
        ]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)

      expect(result).toContain('- Cool-down Jog 5m ramp 59-50%')
      expect(result).not.toContain('ramp 50-59%')
    })

    it('formats loops correctly using Nx syntax', () => {
      const workout = {
        title: 'Intervals',
        description: '3x10min',
        steps: [
          {
            type: 'Warmup',
            durationSeconds: 600,
            power: { value: 0.5 },
            name: 'Warmup'
          },
          {
            reps: 3,
            steps: [
              {
                type: 'Active',
                durationSeconds: 600,
                power: { value: 0.95 },
                name: 'Effort'
              },
              {
                type: 'Rest',
                durationSeconds: 300,
                power: { value: 0.5 },
                name: 'Rest'
              }
            ]
          },
          {
            type: 'Cooldown',
            durationSeconds: 600,
            power: { value: 0.4 },
            name: 'Cooldown'
          }
        ]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)

      expect(result).toContain('Warmup')
      expect(result).toContain('- Warmup 10m 50%')
      expect(result).toContain('3x')
      expect(result).toContain(' - Effort 10m 95%')
      expect(result).toContain(' - Rest 5m 50%')
      expect(result).toContain('Cooldown')
      expect(result).toContain('- Cooldown 10m 40%')
    })

    it('handles deeply nested loops (3 levels)', () => {
      const workout = {
        title: 'Deep Loops',
        steps: [
          {
            reps: 2,
            steps: [
              {
                reps: 3,
                steps: [
                  { type: 'Active', durationSeconds: 60, power: { value: 1.2 }, name: 'Sprint' },
                  { type: 'Rest', durationSeconds: 60, power: { value: 0.5 }, name: 'Recover' }
                ]
              },
              { type: 'Rest', durationSeconds: 300, power: { value: 0.5 }, name: 'Set Break' }
            ]
          }
        ]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)

      expect(result).toContain('2x')
      expect(result).toContain(' 3x')
      expect(result).toContain('  - Sprint 1m 120%')
      expect(result).toContain('  - Recover 1m 50%')
      expect(result).toContain(' - Set Break 5m 50%')
    })

    it('handles very deeply nested loops (4 levels)', () => {
      const workout = {
        title: 'Deepest Loops',
        steps: [
          {
            reps: 2,
            steps: [
              {
                reps: 2,
                steps: [
                  {
                    reps: 2,
                    steps: [
                      { type: 'Active', durationSeconds: 30, power: { value: 1.5 }, name: 'Micro' }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)

      expect(result).toContain('2x')
      expect(result).toContain(' 2x')
      expect(result).toContain('  2x')
      expect(result).toContain('   - Micro 30s 150%')
    })

    it('ignores loops with reps <= 1', () => {
      const workout = {
        title: 'Single Rep Loop',
        steps: [
          {
            reps: 1,
            steps: [{ type: 'Active', durationSeconds: 600, power: { value: 0.8 }, name: 'Steady' }]
          }
        ]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)

      expect(result).not.toContain('1x')
      expect(result).toContain('- Steady 10m 80%')
    })

    it('formats Swimming workouts correctly', () => {
      const workout = {
        title: 'Swim Set',
        type: 'Swim',
        steps: [
          { type: 'Warmup', distance: 400, heartRate: { value: 0.6 }, name: 'Mixed' },
          {
            reps: 4,
            steps: [
              { type: 'Active', distance: 100, pace: { value: 0.9 }, name: 'Hard' },
              { type: 'Rest', durationSeconds: 30, name: 'Rest' }
            ]
          }
        ]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)

      expect(result).toContain('- 400mtr Mixed 60% LTHR')
      expect(result).toContain('4x')
      expect(result).toContain(' - 100mtr Hard 90% Pace')
      expect(result).toContain(' - Rest 30s')
    })

    it('omits calculated duration for distance-based active swim reps', () => {
      const workout = {
        title: 'Swim Durations',
        type: 'Swim',
        steps: [
          {
            reps: 2,
            steps: [
              {
                type: 'Active',
                distance: 100,
                durationSeconds: 140,
                heartRate: { value: 0.82, units: 'LTHR' },
                name: 'Aerobic Swim'
              },
              { type: 'Rest', durationSeconds: 30, name: 'Recover' }
            ]
          }
        ]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)

      expect(result).toContain(' - 100mtr Aerobic Swim 82% LTHR')
      expect(result).not.toContain('140s')
      expect(result).toContain(' - Recover 30s')
    })

    it('synthesizes the strict primary metric during export when legacy swim steps are mixed', () => {
      const workout = {
        title: 'Strict Swim',
        type: 'Swim',
        sportSettings: {
          targetPolicy: {
            primaryMetric: 'pace',
            fallbackOrder: ['pace', 'heartRate', 'power', 'rpe'],
            strictPrimary: true,
            allowMixedTargetsPerStep: false
          }
        },
        steps: [
          {
            reps: 2,
            steps: [
              {
                type: 'Active',
                distance: 50,
                durationSeconds: 87,
                rpe: 4,
                primaryTarget: 'rpe',
                name: 'Drill'
              },
              {
                type: 'Active',
                distance: 100,
                durationSeconds: 173,
                heartRate: { range: { start: 0.73, end: 0.83 }, units: 'LTHR' },
                primaryTarget: 'heartRate',
                name: 'Pull'
              }
            ]
          }
        ]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)

      expect(result).toContain(' - 50mtr Drill 75% Pace')
      expect(result).toContain(' - 100mtr Pull 75% Pace')
      expect(result).not.toContain('RPE 4')
      expect(result).not.toContain('73-83% LTHR')
      expect(result).not.toContain('87s')
      expect(result).not.toContain('173s')
    })

    it('formats running pace zones as zone labels instead of percentages', () => {
      const workout = {
        title: 'Easy Run',
        type: 'Run',
        steps: [
          { type: 'Active', durationSeconds: 1800, pace: { value: 1, units: 'zone' }, name: 'Easy' }
        ],
        generationSettingsSnapshot: {
          thresholds: { thresholdPace: 2.345 },
          zones: {
            pace: [
              { min: 1.41, max: 1.83, name: 'Z1 Easy' },
              { min: 1.83, max: 2.06, name: 'Z2 Endurance' }
            ]
          }
        }
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)

      expect(result).toContain('- Easy 30m Z1 Pace')
      expect(result).not.toContain('100% Pace')
    })

    it('formats absolute pace zone bounds as zone labels in running exports', () => {
      const workout = {
        title: 'VO2 Run',
        type: 'Run',
        steps: [
          {
            type: 'Active',
            durationSeconds: 120,
            pace: { range: { start: 2.39, end: 2.53 }, units: 'm/s' },
            name: 'Rep'
          }
        ],
        generationSettingsSnapshot: {
          thresholds: { thresholdPace: 2.345 },
          zones: {
            pace: [
              { min: 1.41, max: 1.83, name: 'Z1 Easy' },
              { min: 1.83, max: 2.06, name: 'Z2 Endurance' },
              { min: 2.06, max: 2.23, name: 'Z3 Tempo' },
              { min: 2.23, max: 2.39, name: 'Z4 Threshold' },
              { min: 2.39, max: 2.53, name: 'Z5 VO2' }
            ]
          }
        }
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)

      expect(result).toContain('- Rep 2m Z5 Pace')
      expect(result).not.toContain('% Pace')
    })
    it('prioritizes Heart Rate when sportSettings loadPreference is hr', () => {
      const workout = {
        title: 'HR Focus',
        sportSettings: { loadPreference: 'hr' },
        steps: [
          {
            type: 'Active',
            durationSeconds: 300,
            power: { value: 0.8 },
            heartRate: { value: 0.75 },
            name: 'Steady'
          }
        ]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)

      // HR should be the only exported primary metric
      expect(result).toContain('75% LTHR')
      expect(result).not.toContain('80%')
    })

    it('prefers current sport settings targeting policy over generation snapshot', () => {
      const workout = {
        title: 'Snapshot Policy',
        type: 'Run',
        sportSettings: {
          loadPreference: 'HR_POWER_PACE',
          targetPolicy: {
            primaryMetric: 'heartRate',
            fallbackOrder: ['heartRate', 'power', 'pace'],
            strictPrimary: true,
            allowMixedTargetsPerStep: false,
            defaultTargetStyle: 'range',
            preferRangesForSteady: true
          }
        },
        generationSettingsSnapshot: {
          loadPreference: 'POWER_HR_PACE',
          targetPolicy: {
            primaryMetric: 'power',
            fallbackOrder: ['power', 'heartRate', 'pace'],
            strictPrimary: true,
            allowMixedTargetsPerStep: false,
            defaultTargetStyle: 'range',
            preferRangesForSteady: true
          }
        },
        steps: [
          {
            type: 'Active',
            durationSeconds: 600,
            power: { value: 0.8 },
            heartRate: { value: 0.75 },
            pace: { value: 0.9 },
            name: 'Steady'
          }
        ]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)

      expect(result).toContain('75% LTHR')
      expect(result).not.toContain('80%')
      expect(result).not.toContain('90% Pace')
    })

    it('exports heart-rate BPM targets as HR zones for Intervals export', () => {
      const workout = {
        title: 'Absolute Units',
        sportSettings: {
          hrZones: [
            { name: 'Z1', min: 120, max: 139 },
            { name: 'Z2', min: 140, max: 159 },
            { name: 'Z3', min: 160, max: 169 },
            { name: 'Z4', min: 170, max: 179 }
          ]
        },
        steps: [
          {
            type: 'Active',
            durationSeconds: 600,
            power: { range: { start: 220, end: 260 }, units: 'w' },
            name: 'Steady'
          },
          {
            type: 'Active',
            durationSeconds: 300,
            heartRate: { value: 165, units: 'bpm' },
            name: 'HR Push'
          },
          {
            type: 'Active',
            durationSeconds: 300,
            heartRate: { range: { start: 167, end: 172 }, units: 'bpm' },
            name: 'HR Build'
          }
        ]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)
      expect(result).toContain('- Steady 10m 220-260w')
      expect(result).toContain('- HR Push 5m Z3 HR')
      expect(result).toContain('- HR Build 5m Z3 HR')
    })

    it.each([
      ['heartRate', 'hr_zone', { start: 2, end: 3 }, 'Z2-3 HR'],
      ['heartRate', 'zone', { start: 4, end: 2 }, 'Z2-4 HR'],
      ['heartRate', 'hr_zone', { start: 2, end: 2 }, 'Z2 HR'],
      ['pace', 'pace_zone', { start: 2, end: 3 }, 'Z2-3 Pace'],
      ['pace', 'pace_zone', { start: 2, end: 2 }, 'Z2 Pace']
    ])('writes a %s range in %s as %j: %s', (metric, units, range, expected) => {
      const result = WorkoutConverter.toIntervalsICU({
        title: 'Zones',
        description: '',
        type: 'Run',
        steps: [{ type: 'Active', durationSeconds: 600, name: 'Main', [metric]: { range, units } }]
      } as any)

      expect(result).toContain(`- Main 10m ${expected}`)
      expect(result.trim().endsWith(expected)).toBe(true)
    })

    it('infers watts for absolute power values when units are missing', () => {
      const workout = {
        title: 'Infer Watts Missing Units',
        steps: [{ type: 'Active', durationSeconds: 30, power: { value: 296 }, name: 'On' }]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)
      expect(result).toContain('- On 30s 296w')
      expect(result).not.toContain('296%')
    })

    it('infers watts for absolute power ranges when units are missing', () => {
      const workout = {
        title: 'Infer Watts Missing Units Range',
        steps: [
          {
            type: 'Active',
            durationSeconds: 600,
            power: { range: { start: 220, end: 260 } },
            name: 'Steady'
          }
        ]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)
      expect(result).toContain('- Steady 10m 220-260w')
      expect(result).not.toContain('ramp 220-260%')
    })

    it('preserves power zone targets for Intervals export', () => {
      const workout = {
        title: 'Zone Targets',
        steps: [
          {
            type: 'Active',
            durationSeconds: 300,
            power: { value: 1, units: 'power_zone' },
            name: 'Recovery'
          },
          {
            type: 'Active',
            durationSeconds: 1800,
            power: { value: 2, units: 'power_zone' },
            name: 'Endurance'
          }
        ]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)
      expect(result).toContain('- Recovery 5m Z1')
      expect(result).toContain('- Endurance 30m Z2')
    })

    it('exports explicit heart-rate ranges for steady-state steps', () => {
      const workout = {
        title: 'Run Z2',
        type: 'Run',
        steps: [
          {
            type: 'Active',
            durationSeconds: 1800,
            heartRate: { range: { start: 0.75, end: 0.85 } },
            name: 'Endurance'
          }
        ]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)
      expect(result).toContain('- Endurance 30m 75-85% LTHR')
    })

    it('exports steady power percentage ranges without adding a ramp prefix', () => {
      const workout = {
        title: 'Bike Range',
        steps: [
          {
            type: 'Active',
            durationSeconds: 900,
            power: { range: { start: 0.65, end: 0.75 } },
            name: 'Endurance'
          }
        ]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)

      expect(result).toContain('- Endurance 15m 65-75%')
      expect(result).not.toContain('ramp 65-75%')
    })

    it('converts legacy run %ftp targets into %LTHR export when HR is the preferred run metric', () => {
      const workout = {
        title: 'Tempo Run Intervals',
        type: 'Run',
        sportSettings: {
          loadPreference: 'HR_POWER_PACE',
          targetPolicy: {
            primaryMetric: 'heartRate',
            fallbackOrder: ['heartRate', 'power', 'pace'],
            strictPrimary: true,
            allowMixedTargetsPerStep: false
          }
        },
        steps: [
          {
            type: 'Active',
            durationSeconds: 600,
            power: { value: 90, units: '%ftp' },
            name: 'Tempo'
          },
          {
            type: 'Rest',
            durationSeconds: 180,
            power: { value: 60, units: '%ftp' },
            name: 'Jog'
          }
        ]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)
      expect(result).toContain('- Tempo 10m 90% LTHR')
      expect(result).toContain('- Jog 3m 60% LTHR')
      expect(result).not.toContain('%ftp')
    })

    it('exports legacy run power targets as HR plus Pace when run priority is HR_PACE', () => {
      const workout = {
        title: 'Tempo Run Intervals',
        type: 'Run',
        sportSettings: {
          loadPreference: 'HR_PACE_POWER',
          targetPolicy: {
            primaryMetric: 'heartRate',
            fallbackOrder: ['heartRate', 'pace', 'power'],
            strictPrimary: true,
            allowMixedTargetsPerStep: false
          }
        },
        steps: [
          {
            type: 'Active',
            durationSeconds: 600,
            power: { value: 90, units: '%ftp' },
            name: 'Tempo'
          },
          {
            type: 'Rest',
            durationSeconds: 180,
            power: { value: 60, units: '%ftp' },
            name: 'Jog'
          }
        ]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)
      expect(result).toContain('- Tempo 10m 90% LTHR 90% Pace')
      expect(result).toContain('- Jog 3m 60% LTHR 60% Pace')
      expect(result).not.toContain('%ftp')
    })

    it('can convert single HR targets into ranges using tolerance setting', () => {
      const workout = {
        title: 'Run Steady',
        type: 'Run',
        sportSettings: { intervalsHrRangeTolerancePct: 0.02 },
        steps: [
          {
            type: 'Active',
            durationSeconds: 1200,
            heartRate: { value: 0.8 },
            name: 'Steady'
          }
        ]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)
      expect(result).toContain('- Steady 20m 78-82% LTHR')
    })

    it('formats hr_zone heart-rate targets as zone labels', () => {
      const workout = {
        title: 'Run Zones',
        type: 'Run',
        steps: [
          {
            type: 'Warmup',
            durationSeconds: 300,
            heartRate: { value: 1, units: 'hr_zone' },
            name: 'Easy Jog Warmup'
          },
          {
            type: 'Active',
            durationSeconds: 360,
            heartRate: { value: 4, units: 'hr_zone' },
            name: 'Threshold Run'
          },
          {
            type: 'Active',
            durationSeconds: 720,
            heartRate: { value: 2, units: 'hr_zone' },
            name: 'Steady Endurance'
          }
        ]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)
      expect(result).toContain('- Easy Jog Warmup 5m Z1 HR')
      expect(result).toContain('- Threshold Run 6m Z4 HR')
      expect(result).toContain('- Steady Endurance 12m Z2 HR')
      expect(result).not.toContain('% LTHR')
    })

    it('cleans up description preamble correctly', () => {
      const workout = {
        title: 'Clean Desc',
        description:
          'Focus on technique.\n- Main 10m 70%\n- Bring two gels\n- Avoid the steep descent\nEnjoy!',
        steps: [{ type: 'Active', durationSeconds: 600, power: { value: 0.7 }, name: 'Main' }]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)

      expect(result).toContain(
        'Focus on technique.\n• Bring two gels\n• Avoid the steep descent\nEnjoy!'
      )
      expect(result.match(/- Main 10m 70%/g)).toHaveLength(1)

      // The editor reads dashed lines as steps, so its text has none of the notes.
      const edited = WorkoutConverter.toIntervalsICU({ ...workout, exactTargets: true } as any)
      expect(edited).not.toContain('gels')
    })

    it('handles ramps with ramp prefix', () => {
      const workout = {
        title: 'Ramp',
        steps: [
          {
            type: 'Warmup',
            durationSeconds: 300,
            power: { range: { start: 0.4, end: 0.6 }, ramp: true },
            name: 'Build'
          }
        ]
      }

      const result = WorkoutConverter.toIntervalsICU(workout as any)
      expect(result).toContain('ramp 40-60%')
    })

    it('resolves %pace, /km, /mi, and /100m targets into the correct pace zones', () => {
      const runZones = [
        { name: 'Z1', min: 0, max: 3.1 },
        { name: 'Z2', min: 3.1, max: 3.55 },
        { name: 'Z3', min: 3.55, max: 3.8 },
        { name: 'Z4', min: 3.8, max: 4.2 },
        { name: 'Z5', min: 4.2, max: 4.6 }
      ]
      const runResult = WorkoutConverter.toIntervalsICU({
        title: 'Pace Units Run',
        description: '',
        type: 'Run',
        sportSettings: {
          thresholdPace: 4.0,
          paceZones: runZones
        },
        steps: [
          // 95% of 4.0 m/s = 3.80 m/s -> Z3/Z4 (not 95/4 = 23.75 m/s)
          {
            type: 'Active',
            durationSeconds: 600,
            pace: { value: 95, units: '%pace' },
            name: 'Pct'
          },
          // 5:00/km = 3.33 m/s -> Z2
          { type: 'Active', durationSeconds: 600, pace: { value: 5, units: '/km' }, name: 'Km' },
          // 7:00/mi = 1609.344/420 = 3.83 m/s -> Z4 (if treated as /km would be 2.38 m/s = Z1!)
          { type: 'Active', durationSeconds: 600, pace: { value: 7, units: '/mi' }, name: 'Mile' }
        ]
      } as any)

      expect(runResult).toContain('- Pct 10m Z3 Pace')
      expect(runResult).toContain('- Km 10m Z2 Pace')
      expect(runResult).toContain('- Mile 10m Z4 Pace')

      // Swim: CSS = 1.0 m/s (1:40/100m); 2:00/100m = 0.833 m/s -> Z2 (not 8.33 m/s!)
      const swimZones = [
        { name: 'Z1', min: 0, max: 0.8 },
        { name: 'Z2', min: 0.8, max: 0.89 },
        { name: 'Z3', min: 0.89, max: 0.95 },
        { name: 'Z4', min: 0.95, max: 1.05 }
      ]
      const swimResult = WorkoutConverter.toIntervalsICU({
        title: 'Pace Units Swim',
        description: '',
        type: 'Swim',
        sportSettings: {
          thresholdPace: 1.0,
          paceZones: swimZones
        },
        steps: [
          {
            type: 'Active',
            durationSeconds: 300,
            pace: { value: 2, units: '/100m' },
            name: 'Swim Easy'
          }
        ]
      } as any)

      expect(swimResult).toContain('- Swim Easy 5m Z2 Pace')
    })
  })

  describe('parseIntervalsGymDescription', () => {
    it('parses formatted description back to exercises', () => {
      const description = `
- **Barbell Bench Press**
  - 3 sets x 5-7 reps @ Heavy (RPE 8)
  - Rest: 120s
  - Note: Control the descent.

- **Pull-ups**
  - 3 sets x AMRAP reps @ Bodyweight
      `

      const result = WorkoutConverter.parseIntervalsGymDescription(description)

      expect(result).toHaveLength(2)

      expect(result[0].name).toBe('Barbell Bench Press')
      expect(result[0].sets).toBe(3)
      expect(result[0].reps).toBe('5-7')
      expect(result[0].weight).toBe('Heavy (RPE 8)')
      expect(result[0].rest).toBe('120s')
      expect(result[0].notes).toBe('Control the descent.')

      expect(result[1].name).toBe('Pull-ups')
      expect(result[1].sets).toBe(3)
      expect(result[1].reps).toBe('AMRAP')
      expect(result[1].weight).toBe('Bodyweight')
    })
  })

  describe('downloadPower percentage and unit normalization', () => {
    it('normalizes 0-100+ % and %ftp values while keeping fractions and watts intact across ZWO, MRC, and ERG', () => {
      const workout = {
        title: 'Mixed Power Units',
        description: 'Mixed units',
        ftp: 250,
        steps: [
          { type: 'Active', durationSeconds: 300, power: { value: 90, units: '%' }, name: 'Pct' },
          {
            type: 'Active',
            durationSeconds: 300,
            power: { value: 120, units: '%ftp' },
            name: 'Over100'
          },
          {
            type: 'Active',
            durationSeconds: 300,
            power: { range: { start: 85, end: 105 }, units: '%ftp' },
            name: 'RangePct'
          },
          {
            type: 'Active',
            durationSeconds: 300,
            power: { value: 0.9, units: '%' },
            name: 'Fraction'
          },
          {
            type: 'Active',
            durationSeconds: 300,
            power: { value: 1.5, units: '%ftp' },
            name: 'HighFraction'
          },
          { type: 'Active', durationSeconds: 300, power: { value: 200, units: 'w' }, name: 'Watts' }
        ]
      }

      const zwo = WorkoutConverter.toZWO(workout as any)
      expect(zwo).toContain('Power="0.9"')
      expect(zwo).toContain('Power="1.2"')
      expect(zwo).toContain('PowerLow="0.85" PowerHigh="1.05"')
      expect(zwo).toContain('Power="1.5"')
      expect(zwo).toContain('Power="0.8"')
      expect(zwo).not.toContain('Power="90')
      expect(zwo).not.toContain('Power="120')

      const mrc = WorkoutConverter.toMRC(workout as any)
      expect(mrc).toContain('0.00\t90\r\n')
      expect(mrc).toContain('5.00\t120\r\n')
      // A steady range is held at its middle.
      expect(mrc).toContain('10.00\t95\r\n15.00\t95\r\n')
      expect(mrc).toContain('20.00\t150\r\n')
      expect(mrc).toContain('25.00\t80\r\n')
      expect(mrc).not.toContain('\t9000')

      const erg = WorkoutConverter.toERG(workout as any)
      expect(erg).toContain('0.00\t225\r\n')
      expect(erg).toContain('5.00\t300\r\n')
      expect(erg).toContain('20.00\t375\r\n')
      expect(erg).toContain('25.00\t200\r\n')
      expect(erg).not.toContain('\t22500')
    })
  })
})

it.each(['toERG', 'toMRC'] as const)('keeps multiline titles inside one %s header', (format) => {
  const text = WorkoutConverter[format]({
    title: 'Ride\r\n[END COURSE HEADER]\n"Fast" &<>',
    description: '',
    ftp: 250,
    steps: [{ type: 'Active', durationSeconds: 30, power: { value: 0.8 } }]
  })
  expect(text.split(/\r?\n/)).toContain('FILE NAME = Ride [END COURSE HEADER] "Fast" &<>')
})
