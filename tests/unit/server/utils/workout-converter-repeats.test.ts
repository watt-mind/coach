import { beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkoutConverter } from '../../../../server/utils/workout-converter'
import { WorkoutParser } from '../../../../server/utils/workout-parser'

const { messages } = vi.hoisted(() => ({ messages: [] as Array<{ name: string; data: any }> }))
vi.mock('@markw65/fit-file-writer', () => ({
  FitWriter: class {
    writeMessage(name: string, data: any) {
      messages.push({ name, data })
    }
    finish() {
      return new DataView(new ArrayBuffer(0))
    }
  }
}))

const step = (seconds: number, value?: number) => ({
  type: 'Active' as const,
  durationSeconds: seconds,
  ...(value ? { power: { value } } : {})
})

// 600 + 2 x (3 x (30 + 15) + 120) + 300 = 1410 seconds in 16 steps
const workout: any = {
  title: 'Repeats',
  description: '',
  ftp: 200,
  steps: [
    step(600, 0.5),
    {
      type: 'Active',
      reps: 2,
      steps: [
        { type: 'Active', reps: 3, power: { value: 1.2 }, steps: [step(30), step(15, 0.4)] },
        step(120, 0.6)
      ]
    },
    step(300, 0.5)
  ]
}

describe('download repeat sets', () => {
  beforeEach(() => {
    messages.length = 0
  })

  it('writes every repetition to ZWO', () => {
    const zwo = WorkoutConverter.toZWO(workout)
    const durations = [...zwo.matchAll(/Duration="(\d+)"/g)].map((match) => Number(match[1]))

    expect(durations).toHaveLength(16)
    expect(durations.reduce((sum, value) => sum + value, 0)).toBe(1410)
    expect(zwo.match(/Power="1.2"/g)).toHaveLength(6)
  })

  it('writes every repetition to FIT', () => {
    WorkoutConverter.toFIT(workout)
    const steps = messages.filter((message) => message.name === 'workout_step')

    expect(messages.find((message) => message.name === 'workout')?.data.num_valid_steps).toBe(16)
    expect(steps.map((message) => message.data.message_index.value)).toEqual([...Array(16).keys()])
    expect(steps.reduce((sum, message) => sum + message.data.duration_value, 0)).toBe(1_410_000)
  })

  it.each(['toMRC', 'toERG'] as const)('writes every repetition with %s', (format) => {
    const rows = WorkoutConverter[format](workout)
      .split('[COURSE DATA]\r\n')[1]!
      .split('\r\n')
      .slice(0, -1)

    expect(rows).toHaveLength(32)
    expect(rows.at(-1)).toMatch(/^23\.50\t/)
  })

  it('refuses a repeat count that would not fit in a file', () => {
    const huge: any = { ...workout, steps: [{ reps: 1_000_000_000, steps: [step(30, 1)] }] }

    expect(() => WorkoutConverter.toZWO(huge)).toThrow('too many repeated steps')
  })
})

it('repeats a single step with a repeat count in every format', () => {
  messages.length = 0
  const repeated: any = { ...workout, steps: [{ ...step(60, 0.85), reps: 5 }] }

  WorkoutConverter.toFIT(repeated)
  expect(messages.filter((message) => message.name === 'workout_step')).toHaveLength(5)
  expect(WorkoutConverter.toZWO(repeated).match(/Duration="60"/g)).toHaveLength(5)

  const text = WorkoutConverter.toIntervalsICU(repeated)
  expect(WorkoutParser.parseIntervalsICU(text)).toMatchObject([
    { reps: 5, steps: [{ durationSeconds: 60, power: { value: 0.85 } }] }
  ])
})

it('keeps a bpm target in the text without zones and LTHR', () => {
  const save = (text: string) => WorkoutParser.parseIntervalsICU(text, { workoutType: 'Run' })
  const text = (steps: any[]) =>
    WorkoutConverter.toIntervalsICU({ title: '', description: '', type: 'Run', steps })
  const saved = save('- 10m 150bpm\n- 5m 140-150bpm')

  expect(text(saved)).toContain('150bpm')
  expect(save(text(saved))).toEqual(saved)
})
