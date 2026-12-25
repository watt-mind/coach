import { describe, expect, it } from 'vitest'
import {
  listExecutablePlannedSteps,
  plannedStepDurationSeconds,
  plannedStepReps,
  traversePlannedSteps
} from './planned-step-traversal'

const summary = (nodes: unknown) =>
  traversePlannedSteps(nodes).map((row) =>
    row.kind === 'repeat'
      ? `${row.depth} x${row.reps}`
      : `${row.depth} ${row.step.name} ${row.path}`
  )

describe('traversePlannedSteps', () => {
  it('expands nested repeats and announces each of them', () => {
    const nodes = [
      { name: 'warmup' },
      { reps: 2, steps: [{ reps: 2, steps: [{ name: 'on' }] }, { name: 'rest' }] }
    ]
    expect(summary(nodes)).toEqual([
      '0 warmup 0',
      '0 x2',
      '1 x2',
      '2 on 1-0-0-0-0',
      '2 on 1-0-0-1-0',
      '1 rest 1-0-1',
      '1 x2',
      '2 on 1-1-0-0-0',
      '2 on 1-1-0-1-0',
      '1 rest 1-1-1'
    ])
    expect(listExecutablePlannedSteps(nodes).map((row) => row.step.name)).toEqual([
      'warmup',
      'on',
      'on',
      'rest',
      'on',
      'on',
      'rest'
    ])
  })

  it('repeats a single step with its own count', () => {
    expect(summary([{ name: 'on', reps: 3 }, { name: 'off' }])).toEqual([
      '0 x3',
      '1 on 0-0',
      '1 on 0-1',
      '1 on 0-2',
      '0 off 1'
    ])
    expect(listExecutablePlannedSteps([{ repeat: 2 }, { intervals: 2, steps: [{}] }])).toHaveLength(
      4
    )
  })

  it('does not announce or indent a container that runs once', () => {
    expect(summary([{ steps: [{ name: 'a' }] }])).toEqual(['0 a 0-0-0'])
  })

  it.each([
    [undefined, 1],
    [null, 1],
    [0, 1],
    [-3, 1],
    ['abc', 1],
    [NaN, 1],
    [Infinity, 1],
    [0.5, 1],
    [2.9, 2],
    ['3', 3]
  ])('reads a repeat count of %s as %s', (reps, expected) => {
    expect(plannedStepReps({ reps })).toBe(expected)
    expect(listExecutablePlannedSteps([{ reps, steps: [{}] }])).toHaveLength(expected)
  })

  it('keeps untimed and distance steps, and treats an empty container as a step', () => {
    const nodes = [{ name: 'lap' }, { name: 'far', distance: 1000 }, { name: 'empty', steps: [] }]
    expect(listExecutablePlannedSteps(nodes).map((row) => row.step)).toEqual(nodes)
    expect(nodes.map(plannedStepDurationSeconds)).toEqual([0, 0, 0])
  })

  it('ignores anything that is not a step but keeps the positions', () => {
    expect(summary([null, 'x', { name: 'a' }, { reps: 2, steps: [null] }])).toEqual([
      '0 a 2',
      '0 x2'
    ])
    for (const nodes of [undefined, null, {}, 'steps']) expect(summary(nodes)).toEqual([])
  })
})

describe('plannedStepDurationSeconds', () => {
  it.each(['durationSeconds', 'duration', 'duration_s', 'elapsed_time'])('accepts %s', (field) => {
    expect(plannedStepDurationSeconds({ [field]: 90 })).toBe(90)
    expect(plannedStepDurationSeconds({ [field]: '90' })).toBe(90)
    expect(plannedStepDurationSeconds({ [field]: 'soon' })).toBe(0)
  })

  it('takes the first field that has a value', () => {
    expect(plannedStepDurationSeconds({ durationSeconds: 0, duration: 60, duration_s: 70 })).toBe(
      60
    )
  })
})
