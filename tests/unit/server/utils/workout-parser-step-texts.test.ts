import { describe, expect, it } from 'vitest'
import { WorkoutParser } from '../../../../server/utils/workout-parser'
import { expandWallRests } from '../../../../shared/planned-wall-rests'

const parse = (text: string, workoutType = 'Ride') =>
  WorkoutParser.parseIntervalsICU(text, { workoutType })

describe('metres of a run inside a repeat', () => {
  it.each([
    ['4x\n  - 100m strides', (steps: any) => steps[0].steps[0]],
    ['2x\n  - 2x\n    - 100m strides', (steps: any) => steps[0].steps[0].steps[0]],
    ['4x\n  - 2x 100m strides 20s rest', (steps: any) => steps[0].steps[0].steps[0]],
    ['- 2x 100m strides\n3x\n  - 2x 100m strides', (steps: any) => steps[1].steps[0].steps[0]]
  ])('reads %j as metres', (text, step) => {
    expect(step(parse(text, 'Run'))).toMatchObject({ distance: 100 })
    expect(step(parse(text, 'Run')).durationSeconds).toBeUndefined()
  })

  it('still reads a single "100m" as minutes', () => {
    expect(parse('- 100m', 'Run')[0]!.durationSeconds).toBe(6000)
  })
})

describe('a decimal comma', () => {
  it.each([
    ['- 1,25m 80%', 75],
    ['- 1,25h 60%', 4500],
    ['- 0,125m 150%', 8]
  ])('reads %j like a point', (text, seconds) => {
    expect(parse(text)[0]).toMatchObject({ durationSeconds: seconds })
  })

  it('reads "10,500m" as ten and a half kilometres', () => {
    expect(parse('- 10,500m 70%', 'Run')[0]).toMatchObject({ distance: 10500 })
  })
})

describe('a target range written with spaces or a dash', () => {
  it.each(['80 – 90%', '80 - 90%', '80–90%', '80% - 90%', '80 - 90 %'])('reads %j', (range) => {
    expect(parse(`- 10m ${range}`)[0]!.power).toMatchObject({ range: { start: 0.8, end: 0.9 } })
  })

  it.each([
    ['200 – 220 watts', 'power', { start: 200, end: 220 }],
    ['140 – 150bpm', 'heartRate', { start: 140, end: 150 }],
    ['Z2 – Z3', 'power', { start: 2, end: 3 }],
    ['3,5 – 4 m/s', 'pace', { start: 3.5, end: 4 }]
  ] as const)('reads %j', (range, target, expected) => {
    expect(parse(`- 10m ${range}`)[0]![target]).toMatchObject({ range: expected })
  })

  it.each([
    ['- 10m Interval 1 - 90%', 0.9],
    ['- 10m 2x20 - 90%', 0.9],
    ['- 30/30 - 120% 10m', 1.2],
    ['- Block 30 - 90% 10m', 0.9],
    ['- Over 5 x 40 - 95% 10m', 0.95]
  ])('leaves a number of the name in %j out of the target', (text, value) => {
    const [step] = parse(text)
    expect((step!.steps?.[0] ?? step)!.power).toMatchObject({ value })
  })

  it.each(['- 10m 40 - 85%', '- Warm-up 40 - 85% 10m', '- 10m ramp 40 – 85%', '- 5 km 40 - 85%'])(
    'reads the wide range in %j',
    (text) => {
      expect(parse(text)[0]!.power).toMatchObject({ range: { start: 0.4, end: 0.85 } })
    }
  )
})

describe('an easy swim on a send-off', () => {
  const swim = (text: string) => expandWallRests(parse(text, 'Swim'))

  it('keeps the rest at the wall', () => {
    const [step] = parse('- 8x 100m Easy 1:40/100m on 2:00', 'Swim')[0]!.steps!
    expect(step).toMatchObject({ type: 'Active', name: 'Easy', sendoffSeconds: 120 })

    expect(swim('- 8x 100m Easy 1:40/100m on 2:00')[0].steps).toMatchObject([
      { distance: 100 },
      { type: 'Rest', durationSeconds: 20 }
    ])
  })

  it('does so for a step stored as a rest', () => {
    const stored = {
      type: 'Rest',
      distance: 100,
      durationSeconds: 100,
      sendoffSeconds: 120
    }

    expect(expandWallRests([stored])).toMatchObject([
      { distance: 100 },
      { type: 'Rest', durationSeconds: 20 }
    ])
  })

  it('does not take the easy swim behind it for the rest', () => {
    expect(swim('- 100m Free 1:40/100m on 2:00\n- 200m easy')).toMatchObject([
      { distance: 100 },
      { type: 'Rest', durationSeconds: 20 },
      { distance: 200 }
    ])
  })
})
