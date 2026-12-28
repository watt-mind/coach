import { beforeEach, describe, expect, it, vi } from 'vitest'
import { serializeCanonicalDownload } from '../../../../server/utils/canonical-workout-serializer'
import { WorkoutConverter } from '../../../../server/utils/workout-converter'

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

// 1000 m at the top level, then 2 x 400 m
const structure = {
  steps: [
    { type: 'Active', distance: 1000, power: { value: 0.7 } },
    {
      type: 'Active',
      reps: 2,
      steps: [{ type: 'Active', distance: 400, power: { value: 1 } }]
    }
  ]
}

const download = (
  format: 'zwo' | 'fit' | 'mrc' | 'erg',
  thresholdPace: number | null,
  type?: string
) =>
  serializeCanonicalDownload({
    title: 'Distances',
    description: '',
    workout: type ? ({ type } as any) : undefined,
    ftp: 200,
    structure,
    liveSportSettings: { thresholdPace },
    format
  }) as string

describe('download distance steps', () => {
  beforeEach(() => {
    messages.length = 0
  })

  it('writes distance steps to FIT without needing a pace', () => {
    download('fit', null)
    const steps = messages.filter((message) => message.name === 'workout_step')

    expect(steps.map((message) => message.data.duration_type)).toEqual(Array(3).fill('distance'))
    expect(steps.map((message) => message.data.duration_value)).toEqual([100000, 40000, 40000])
  })

  it('estimates ZWO durations from the threshold pace', () => {
    const durations = [...download('zwo', 4).matchAll(/Duration="(\d+)"/g)].map((m) => m[1])

    expect(durations).toEqual(['250', '100', '100'])
  })

  it.each([4, null])('estimates rides at a riding speed, with threshold pace %s', (pace) => {
    const zwo = download('zwo', pace, 'VirtualRide')

    expect([...zwo.matchAll(/Duration="(\d+)"/g)].map((m) => m[1])).toEqual(['120', '48', '48'])
    // 120 + 48 + 48 seconds
    for (const format of ['mrc', 'erg'] as const) {
      expect(download(format, pace, 'Ride')).toMatch(/\n3\.60\t\d+\r\n\[END COURSE DATA\]$/)
    }
  })

  // The export support matrix refuses pace targets for these formats before the converter
  it('prefers the pace target of a step, also one set on its repeat', () => {
    const zwo = WorkoutConverter.toZWO({
      title: 'Pace',
      description: '',
      thresholdPace: 4,
      steps: [
        {
          type: 'Active',
          reps: 2,
          pace: { value: 5, units: 'm/s' },
          steps: [{ type: 'Active', distance: 400 }]
        }
      ]
    })

    expect([...zwo.matchAll(/Duration="(\d+)"/g)].map((m) => m[1])).toEqual(['80', '80'])
  })

  it.each(['mrc', 'erg'] as const)('estimates %s durations', (format) => {
    // 250 + 100 + 100 seconds
    expect(download(format, 4)).toMatch(/\n7\.50\t\d+\r\n\[END COURSE DATA\]$/)
  })

  it.each(['zwo', 'mrc', 'erg'] as const)('refuses %s with no pace to estimate from', (format) => {
    expect(() => download(format, null)).toThrow(
      expect.objectContaining({
        statusCode: 422,
        message: expect.stringContaining('threshold pace')
      })
    )
  })
})

describe('distance next to an estimated duration', () => {
  it('writes the FIT step by distance', () => {
    messages.length = 0
    WorkoutConverter.toFIT({
      title: 'Both',
      description: '',
      type: 'Run',
      steps: [{ type: 'Active', durationSeconds: 100, distance: 400 }]
    })
    const [step] = messages.filter((message) => message.name === 'workout_step')

    expect(step!.data).toMatchObject({ duration_type: 'distance', duration_value: 40000 })
  })
})

describe('cadence next to power', () => {
  it('can be downloaded, and is written to ZWO', () => {
    const file = (format: 'zwo' | 'fit') =>
      serializeCanonicalDownload({
        title: 'Cadence',
        description: '',
        workout: { type: 'Ride' } as any,
        ftp: 200,
        structure: {
          steps: [
            { type: 'Active', durationSeconds: 60, power: { value: 0.8 }, cadence: 95 },
            { type: 'Active', durationSeconds: 60, cadence: 100 },
            { type: 'Active', durationSeconds: 60 }
          ]
        },
        format
      })

    expect(file('zwo')).toContain('Cadence="95"')
    expect(file('zwo')).toMatch(/<FreeRide Duration="60" Cadence="100"/)
    messages.length = 0
    file('fit')
    const steps = messages.filter((m) => m.name === 'workout_step').map((m) => m.data)
    expect(steps.map((step) => step.target_type)).toEqual(['power', 'cadence', 'open'])
    expect(steps[1]).toMatchObject({
      custom_target_value_low: 95,
      custom_target_value_high: 105
    })
  })
})
