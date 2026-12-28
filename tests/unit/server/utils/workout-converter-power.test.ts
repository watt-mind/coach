import { beforeEach, describe, expect, it, vi } from 'vitest'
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

describe('download power units', () => {
  beforeEach(() => {
    messages.length = 0
  })

  for (const units of ['w', 'watts', '%', undefined]) {
    for (const mode of ['scalar', 'range', 'ramp']) {
      const range = mode !== 'scalar'
      const ramp = mode === 'ramp'
      it(`exports ${units ?? 'legacy'} ${mode} at equivalent intensity`, () => {
        const absolute = units === 'w' || units === 'watts'
        const power = range
          ? { range: { start: absolute ? 100 : 0.4, end: absolute ? 200 : 0.8 }, ramp, units }
          : { value: absolute ? 200 : 0.8, units }
        const workout = {
          title: 'Power',
          description: '',
          ftp: 250,
          steps: [{ type: 'Active' as const, durationSeconds: 60, power }]
        }
        const original = structuredClone(workout)
        const zwo = WorkoutConverter.toZWO(workout)
        expect(zwo).toContain(range ? 'PowerLow="0.4" PowerHigh="0.8"' : 'Power="0.8"')
        // A range that is no ramp is held at its middle: ERG and MRC can only draw lines.
        const [first, last] = ramp ? [40, 80] : range ? [60, 60] : [80, 80]
        expect(WorkoutConverter.toMRC(workout)).toContain(`0.00\t${first}\r\n1.00\t${last}`)
        expect(WorkoutConverter.toERG(workout)).toContain(
          `0.00\t${first * 2.5}\r\n1.00\t${last * 2.5}`
        )
        WorkoutConverter.toFIT(workout)
        expect(messages.find((m) => m.name === 'workout_step')?.data).toMatchObject({
          custom_target_value_low: range ? 1100 : 1190,
          custom_target_value_high: range ? 1200 : 1210
        })
        expect(workout).toEqual(original)
      })
    }
  }

  it.each(['w', 'watts', '%', undefined])('keeps zero rest targets at zero (%s)', (units) => {
    const workout = {
      title: 'Rest',
      description: '',
      steps: [{ type: 'Rest' as const, durationSeconds: 60, power: { value: 0, units } }]
    }
    expect(WorkoutConverter.toZWO(workout)).toContain('Power="0"')
    expect(WorkoutConverter.toMRC(workout)).toContain('0.00\t0\r\n1.00\t0')
    expect(WorkoutConverter.toERG(workout)).toContain('0.00\t0\r\n1.00\t0')
    WorkoutConverter.toFIT(workout)
    expect(messages.find((m) => m.name === 'workout_step')?.data).toMatchObject({
      custom_target_value_low: 0,
      custom_target_value_high: 0
    })
  })

  it.each([
    [{ range: { start: 0, end: 150 }, ramp: true, units: 'w' }, 1001, 1150],
    [{ range: { start: 200, end: 100 }, ramp: true, units: 'w' }, 1100, 1200],
    [{ value: 5, units: 'w' }, 1001, 1015],
    [{ range: { start: 0, end: 0 }, units: 'w' }, 0, 0],
    [{ range: { start: 1100, end: 1200 }, units: 'w' }, 2100, 2200]
  ])('keeps FIT power targets readable as watts (%o)', (power, low, high) => {
    WorkoutConverter.toFIT({
      title: 'Edge',
      description: '',
      steps: [{ type: 'Active', durationSeconds: 60, power }]
    })
    expect(messages.find((m) => m.name === 'workout_step')?.data).toMatchObject({
      target_type: 'power',
      custom_target_value_low: low,
      custom_target_value_high: high
    })
  })

  it('uses supplied FTP for fractions while keeping absolute watts independent of FTP', () => {
    const workout = {
      title: 'FTP',
      description: '',
      ftp: 400,
      steps: [
        { type: 'Active' as const, durationSeconds: 60, power: { value: 200, units: 'watts' } }
      ]
    }
    expect(WorkoutConverter.toZWO(workout)).toContain('Power="0.5"')
    expect(WorkoutConverter.toMRC(workout)).toContain('0.00\t50')
    expect(WorkoutConverter.toERG(workout)).toContain('0.00\t200')
    WorkoutConverter.toFIT(workout)
    expect(messages.find((m) => m.name === 'workout_step')?.data).toMatchObject({
      custom_target_value_low: 1190,
      custom_target_value_high: 1210
    })
  })

  it('does not assume an FTP when it is absent', () => {
    const workout = {
      title: 'No FTP',
      description: '',
      steps: [{ type: 'Active' as const, durationSeconds: 60, power: { value: 200, units: 'w' } }]
    }
    expect(() => WorkoutConverter.toZWO(workout)).toThrow('Set your FTP')
    expect(() => WorkoutConverter.toMRC(workout)).toThrow('Set your FTP')
    expect(WorkoutConverter.toERG(workout)).toContain('0.00\t200')
  })

  it('resolves power_zone targets in ZWO and FIT from snapshot zones first, then athlete zones, else falls back', () => {
    const snapshotPowerZones = [
      { name: 'Z1', min: 0, max: 140 },
      { name: 'Z2', min: 140, max: 190 },
      { name: 'Z3', min: 190, max: 230 }
    ]
    const athletePowerZones = [
      { name: 'Z1', min: 0, max: 120 },
      { name: 'Z2', min: 120, max: 160 },
      { name: 'Z3', min: 160, max: 200 }
    ]

    // 1. Prefers generationSettingsSnapshot.zones.power over sportSettings.powerZones
    const withSnapshot = {
      title: 'Zones Snapshot',
      description: '',
      ftp: 250,
      generationSettingsSnapshot: {
        zones: { power: snapshotPowerZones }
      },
      sportSettings: {
        powerZones: athletePowerZones
      },
      steps: [
        { type: 'Active' as const, durationSeconds: 600, power: { value: 2, units: 'power_zone' } },
        {
          type: 'Active' as const,
          durationSeconds: 300,
          power: { range: { start: 2, end: 3 }, units: 'power_zone' }
        }
      ]
    }
    const zwoSnapshot = WorkoutConverter.toZWO(withSnapshot as any)
    expect(zwoSnapshot).toContain('PowerLow="0.56" PowerHigh="0.76"')
    expect(zwoSnapshot).toContain('PowerLow="0.56" PowerHigh="0.92"')

    WorkoutConverter.toFIT(withSnapshot as any)
    const fitSnapshotSteps = messages.filter((m) => m.name === 'workout_step').map((m) => m.data)
    expect(fitSnapshotSteps[0]).toMatchObject({
      target_type: 'power',
      custom_target_value_low: 1140,
      custom_target_value_high: 1190
    })
    expect(fitSnapshotSteps[1]).toMatchObject({
      target_type: 'power',
      custom_target_value_low: 1140,
      custom_target_value_high: 1230
    })

    // 2. Falls back to sportSettings.powerZones when snapshot zones are absent
    messages.length = 0
    const withAthleteZones = {
      title: 'Zones Athlete',
      description: '',
      ftp: 200,
      sportSettings: {
        powerZones: athletePowerZones
      },
      steps: [
        { type: 'Active' as const, durationSeconds: 600, power: { value: 2, units: 'power_zone' } }
      ]
    }
    expect(WorkoutConverter.toZWO(withAthleteZones as any)).toContain(
      'PowerLow="0.6" PowerHigh="0.8"'
    )
    WorkoutConverter.toFIT(withAthleteZones as any)
    expect(messages.find((m) => m.name === 'workout_step')?.data).toMatchObject({
      target_type: 'power',
      custom_target_value_low: 1120,
      custom_target_value_high: 1160
    })

    // 3. Keeps today's fallback (FreeRide / open) when no power zones exist
    messages.length = 0
    const withoutZones = {
      title: 'Zones Missing',
      description: '',
      ftp: 250,
      steps: [
        { type: 'Active' as const, durationSeconds: 600, power: { value: 2, units: 'power_zone' } }
      ]
    }
    expect(WorkoutConverter.toZWO(withoutZones as any)).toContain('<FreeRide Duration="600"')
    WorkoutConverter.toFIT(withoutZones as any)
    expect(messages.find((m) => m.name === 'workout_step')?.data).toMatchObject({
      target_type: 'open',
      custom_target_value_low: 0,
      custom_target_value_high: 0
    })
  })

  it('uses heartRate or pace in FIT export when primaryTarget prefers them over a stale power target', () => {
    WorkoutConverter.toFIT({
      title: 'HR Primary',
      description: '',
      type: 'Run',
      ftp: 250,
      sportSettings: { lthr: 170 },
      steps: [
        {
          type: 'Active',
          durationSeconds: 600,
          primaryTarget: 'heartRate',
          power: { value: 0.8, units: '%' },
          heartRate: { value: 145, units: 'bpm' }
        } as any,
        {
          type: 'Active',
          durationSeconds: 600,
          primaryTarget: 'pace',
          power: { value: 0.8, units: '%' },
          pace: { range: { start: 3.3, end: 3.5 }, units: 'm/s' }
        } as any
      ]
    })

    const fitSteps = messages.filter((m) => m.name === 'workout_step').map((m) => m.data)
    expect(fitSteps[0]).toMatchObject({
      target_type: 'heart_rate',
      custom_target_value_low: 242,
      custom_target_value_high: 248
    })
    expect(fitSteps[1]).toMatchObject({
      target_type: 'speed',
      custom_target_value_low: 3300,
      custom_target_value_high: 3500
    })
  })

  const fitSteps = (workout: object) => {
    WorkoutConverter.toFIT({ title: 'Ride', description: '', type: 'Ride', ...workout } as any)
    return messages.filter((m) => m.name === 'workout_step').map((m) => m.data)
  }

  it('uses the power of a step in FIT when its heart rate has no threshold to convert it', () => {
    const step = {
      type: 'Active',
      durationSeconds: 600,
      primaryTarget: 'heartRate',
      heartRate: { value: 0.8, units: 'LTHR' }
    }
    const power = { value: 0.7, units: '%' }
    expect(fitSteps({ ftp: 250, steps: [{ ...step, power }] })).toMatchObject([
      { target_type: 'power', custom_target_value_low: 1165, custom_target_value_high: 1185 }
    ])
    expect(() => fitSteps({ ftp: 250, steps: [step] })).toThrow('threshold heart rate')
  })

  it("keeps the power of a repeat's steps when the repeat itself has a heart rate, and its rest open", () => {
    const exported = fitSteps({
      ftp: 250,
      sportSettings: { lthr: 170 },
      steps: [
        {
          type: 'Active',
          reps: 1,
          primaryTarget: 'heartRate',
          heartRate: { value: 0.8, units: 'LTHR' },
          steps: [
            { type: 'Active', durationSeconds: 60, power: { value: 1.1, units: '%' } },
            { type: 'Rest', durationSeconds: 60 }
          ]
        }
      ]
    })
    expect(exported.map(({ target_type }) => target_type)).toEqual(['power', 'open'])
  })

  it('gives the open last power zone a usable end', () => {
    const powerZones = [
      { min: 0, max: 375 },
      { min: 376, max: 2000 }
    ]
    const steps = [
      { type: 'Active', durationSeconds: 60, power: { value: 2, units: 'power_zone' } }
    ]
    expect(fitSteps({ ftp: 250, sportSettings: { powerZones }, steps })).toMatchObject([
      { custom_target_value_low: 1376, custom_target_value_high: 1451 }
    ])
  })

  it('writes a relative target as a share of the FTP in FIT when there is no FTP', () => {
    const step = (power: object) => ({ type: 'Active', durationSeconds: 60, power })
    expect(
      fitSteps({
        steps: [
          step({ value: 0.8, units: '%' }),
          step({ range: { start: 60, end: 80 }, units: '%' }),
          step({ value: 0, units: '%' })
        ]
      })
    ).toMatchObject([
      { target_type: 'power', custom_target_value_low: 78, custom_target_value_high: 82 },
      { target_type: 'power', custom_target_value_low: 60, custom_target_value_high: 80 },
      { custom_target_value_low: 0, custom_target_value_high: 0 }
    ])
  })

  it.each([
    ['Walk', 'walking'],
    ['Hike', 'hiking'],
    ['Run', 'running'],
    ['Run/Walk', 'running']
  ])('gives a %s the FIT sport %s', (type, sport) => {
    fitSteps({ type, steps: [{ type: 'Active', durationSeconds: 60 }] })
    expect(messages.find((m) => m.name === 'workout')?.data.sport).toBe(sport)
  })

  it('keeps steps of one second at one second', () => {
    const steps = [1, 0.5, 0.8].map((value) => ({
      type: 'Active' as const,
      durationSeconds: 1,
      power: { value, units: '%' }
    }))
    const workout = { title: 'Short', description: '', ftp: 200, steps }
    for (const course of [WorkoutConverter.toMRC(workout), WorkoutConverter.toERG(workout)]) {
      const seconds = [...course.matchAll(/^([\d.]+)\t/gm)].map(([, at]) => Number(at) * 60)
      const lengths = [0, 2, 4].map((row) => seconds[row + 1]! - seconds[row]!)
      lengths.forEach((length) => expect(length).toBeCloseTo(1, 1))
    }
  })
})
