import { describe, expect, it } from 'vitest'
import { formatStructuredPlanForPrompt } from './planned-workout-targets'

describe('formatStructuredPlanForPrompt', () => {
  it('uses numeric power targets instead of stale step title labels', () => {
    const structuredWorkout = {
      steps: [
        {
          type: 'Active',
          name: 'Under (95% FTP)',
          durationSeconds: 600,
          power: { value: 150, units: 'W' }
        }
      ]
    }

    const output = formatStructuredPlanForPrompt(structuredWorkout, { ftp: 200 })

    expect(output).toContain('Step 1 [Active]: 10m @ 150W')
    expect(output).not.toContain('95% FTP')
  })

  it('formats ratio-based power targets with computed watts when ftp is available', () => {
    const structuredWorkout = {
      steps: [
        {
          type: 'Active',
          durationSeconds: 300,
          power: { value: 0.75 }
        }
      ]
    }

    const output = formatStructuredPlanForPrompt(structuredWorkout, { ftp: 250 })

    expect(output).toContain('Step 1 [Active]: 5m @ 75% FTP (~188W)')
  })

  it('supports legacy array-based structures and nested repeated steps', () => {
    const legacy = [
      {
        type: 'Active',
        reps: 2,
        steps: [
          { type: 'Active', duration_s: 180, target_value: 220, target_type: 'POWER' },
          { type: 'Rest', duration_s: 120, power: { value: 0.5 } }
        ]
      }
    ]

    const output = formatStructuredPlanForPrompt(legacy, { ftp: 200 })
    const lines = output.split('\n')

    expect(lines.length).toBe(5)
    expect(lines[0]).toBe('repeat x2:')
    expect(lines[1]).toContain('Step 1 [Active]: 3m @ 220W')
    expect(lines[2]).toContain('Step 2 [Rest]: 2m @ 50% FTP (~100W)')
    expect(lines[4]).toContain('Step 4 [Rest]: 2m @ 50% FTP (~100W)')
  })

  it('numbers only executable steps of a repeat plan', () => {
    const plan = {
      steps: [
        { type: 'Warmup', durationSeconds: 600, power: { range: { start: 0.7, end: 0.8 } } },
        {
          type: 'Repeat',
          reps: 4,
          steps: [
            { type: 'Active', durationSeconds: 240, power: { value: 1.05 } },
            { type: 'Rest', durationSeconds: 120, power: { value: 0.5 } }
          ]
        },
        { type: 'Cooldown', durationSeconds: 600, power: { value: 0.5 } }
      ]
    }

    const rep = (first: number) =>
      [`  Step ${first} [Active]: 4m @ 105% FTP`, `  Step ${first + 1} [Rest]: 2m @ 50% FTP`].join(
        '\n'
      )

    expect(formatStructuredPlanForPrompt(plan)).toBe(
      [
        'Step 1 [Warmup]: 10m @ 70% FTP - 80% FTP',
        'repeat x4:',
        rep(2),
        rep(4),
        rep(6),
        rep(8),
        'Step 10 [Cooldown]: 10m @ 50% FTP'
      ].join('\n')
    )
  })

  it('numbers steps planned by distance and names the distance', () => {
    const plan = [
      { type: 'Active', distance: 100, pace: { value: 1.25, units: 'm/s' } },
      { type: 'Active', distance: 200, durationSeconds: 160 }
    ]

    expect(formatStructuredPlanForPrompt(plan, { workoutType: 'Swim' }).split('\n')).toEqual([
      'Step 1 [Active]: 100 meters @ 1.25 m/s',
      'Step 2 [Active]: 200 meters (~2m 40s) @ N/A'
    ])
  })

  it('does not number open steps, which adherence facts skip', () => {
    const lines = formatStructuredPlanForPrompt([
      { type: 'Active' },
      { type: 'Active', durationSeconds: 60 }
    ]).split('\n')

    expect(lines).toEqual(['- [Active]: Lap @ N/A', 'Step 1 [Active]: 1m @ N/A'])
  })

  it.each([
    ['Run', 170, '170spm'],
    ['Run', 85, '170spm'],
    ['Ride', 90, '90rpm']
  ])('labels %s cadence %d as %s', (workoutType, cadence, expected) => {
    const output = formatStructuredPlanForPrompt([{ durationSeconds: 60, cadence }], {
      workoutType
    })

    expect(output).toContain(`cadence ${expected}`)
  })
})

it.each([
  [{ heartRate: { value: 118, units: 'HR' } }, '118 bpm'],
  [{ type: 'Rest', hr: { range: { start: 110, end: 125 }, units: 'LTHR' } }, '110 bpm - 125 bpm'],
  [{ pace: { value: 3.6, units: 'Pace' } }, '3.6 m/s'],
  [{ pace: { value: 3.6 } }, '3.6 m/s'],
  [{ power: { value: 2, units: 'power_zone' } }, 'Power zone 2'],
  [{ heartRate: { value: 2, units: 'hr_zone' } }, 'HR zone 2'],
  [{ pace: { value: 1, units: 'pace_zone' } }, 'Pace zone 1'],
  [{ pace: { value: 1, units: 'm/s' } }, '1 m/s'],
  [{ pace: { value: 1, units: 'pace' } }, '100% threshold pace'],
  [
    { primaryTarget: 'heartRate', power: { value: 230 }, heartRate: { value: 85, units: 'HR' } },
    '85% max HR'
  ],
  [{ primaryTarget: 'rpe', rpe: 7, power: { value: 230 } }, 'RPE 7']
] as const)('formats the prescribed metric for %j', (step, label) => {
  expect(formatStructuredPlanForPrompt([{ durationSeconds: 60, ...step }])).toContain('@ ' + label)
})

it('describes the rests of a swim send-off without giving them a number', () => {
  const swim = { type: 'Active', distance: 100, pace: { value: 1, units: 'm/s' } }
  const steps = [
    { reps: 2, steps: [{ ...swim, sendoffSeconds: 120 }] },
    { type: 'Active', distance: 200 }
  ]
  expect(formatStructuredPlanForPrompt({ steps }, { workoutType: 'Swim' }).split('\n')).toEqual([
    'repeat x2:',
    '  Step 1 [Active]: 100 meters @ 1 m/s',
    '  - [Rest]: 20s @ N/A',
    '  Step 2 [Active]: 100 meters @ 1 m/s',
    '  - [Rest]: 20s @ N/A',
    'Step 3 [Active]: 200 meters @ N/A'
  ])
  // By a share of the threshold, the rest is known with the threshold.
  const byShare = [{ ...swim, pace: { value: 0.8, units: 'Pace' }, sendoffSeconds: 120 }]
  expect(
    formatStructuredPlanForPrompt(byShare, { workoutType: 'Swim', thresholdPace: 1.25 })
  ).toContain('[Rest]: 20s')
})
