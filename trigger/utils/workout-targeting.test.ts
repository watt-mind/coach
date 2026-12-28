import { describe, expect, it } from 'vitest'
import {
  applyTargetPolicyToStep,
  applyStepIntentGuard,
  applyTargetFormatPolicyToStep,
  normalizeCooldownRampDirection,
  normalizeWarmupRampDirection,
  resolveWorkoutTargeting
} from './workout-targeting'

function midpointOfRange(target: any) {
  if (!target) return null
  if (typeof target.value === 'number') return target.value
  if (
    target.range &&
    typeof target.range.start === 'number' &&
    typeof target.range.end === 'number'
  ) {
    return (target.range.start + target.range.end) / 2
  }
  return null
}

describe('applyStepIntentGuard', () => {
  it('preserves threshold HR targets and corrects the intent when the target is easier', () => {
    const step: any = {
      type: 'Active',
      intent: 'threshold',
      primaryTarget: 'heartRate',
      heartRate: {
        range: { start: 126, end: 141 },
        units: 'bpm'
      }
    }

    applyStepIntentGuard(step, {
      ftp: 250,
      lthr: 168,
      thresholdPace: 0
    })

    expect(step.intent).toBe('endurance')
    expect(step.heartRate?.units).toBe('bpm')
    const bpmMid = midpointOfRange(step.heartRate)
    expect(typeof bpmMid).toBe('number')
    expect(bpmMid).toBe((126 + 141) / 2)
  })

  it('assigns default intent from step type when missing', () => {
    const step: any = {
      type: 'Warmup',
      primaryTarget: 'heartRate',
      heartRate: { value: 180, units: 'bpm' }
    }

    applyStepIntentGuard(step, {
      ftp: 250,
      lthr: 168,
      thresholdPace: 0
    })

    expect(step.intent).toBe('warmup')
    expect(step.heartRate?.units).toBe('bpm')
    const bpmMid = midpointOfRange(step.heartRate)
    expect((bpmMid as number) / 168).toBeLessThanOrEqual(0.7)
  })

  it('preserves explicit power targets and corrects the intent when they disagree', () => {
    const step: any = {
      type: 'Active',
      intent: 'endurance',
      primaryTarget: 'power',
      power: { value: 180, units: 'watts' }
    }

    applyStepIntentGuard(step, {
      ftp: 250,
      lthr: 168,
      thresholdPace: 0
    })

    expect(step.power?.units).toBe('watts')
    const wattsMid = midpointOfRange(step.power)
    expect(typeof wattsMid).toBe('number')
    expect(wattsMid).toBe(180)
    expect(step.intent).toBe('easy')
  })

  it('keeps 110% FTP VO2 targets intact', () => {
    const step: any = {
      type: 'Active',
      intent: 'endurance',
      primaryTarget: 'power',
      power: { value: 1.1, units: '%' }
    }

    applyStepIntentGuard(step, {
      ftp: 290,
      lthr: 168,
      thresholdPace: 0
    })

    expect(step.power).toEqual({ value: 1.1, units: '%' })
    expect(step.intent).toBe('vo2')
  })

  it('converts clamped warmup pace back to /km instead of writing a 0.7 fraction with /km units', () => {
    const step: any = {
      type: 'Warmup',
      durationSeconds: 600,
      primaryTarget: 'pace',
      pace: { value: 6, units: '/km' }
    }

    applyStepIntentGuard(step, {
      ftp: 0,
      lthr: 168,
      thresholdPace: 3.33
    })

    expect(step.intent).toBe('warmup')
    expect(step.pace.units).toBe('/km')
    // 0.70 * 3.33 m/s = 2.331 m/s => 1000 / 2.331 / 60 = 7.15 min/km
    expect(step.pace.value).toBeCloseTo(7.15, 2)
  })

  it('converts clamped warmup targets back to their own units for pace (m/s), heart rate (LTHR), and power (watts)', () => {
    const paceMpsStep: any = {
      type: 'Warmup',
      primaryTarget: 'pace',
      pace: { value: 2.9, units: 'm/s' }
    }
    applyStepIntentGuard(paceMpsStep, { ftp: 0, lthr: 0, thresholdPace: 3.33 })
    expect(paceMpsStep.pace.units).toBe('m/s')
    expect(paceMpsStep.pace.value).toBeCloseTo(0.7 * 3.33, 2)

    const hrRelativeStep: any = {
      type: 'Warmup',
      primaryTarget: 'heartRate',
      heartRate: { value: 0.9, units: 'LTHR' }
    }
    applyStepIntentGuard(hrRelativeStep, { ftp: 0, lthr: 168, thresholdPace: 0 })
    expect(hrRelativeStep.heartRate.units).toBe('LTHR')
    expect(hrRelativeStep.heartRate.value).toBeCloseTo(0.7, 2)

    const powerWattsStep: any = {
      type: 'Warmup',
      primaryTarget: 'power',
      power: { range: { start: 220, end: 240 }, units: 'w' }
    }
    applyStepIntentGuard(powerWattsStep, { ftp: 250, lthr: 0, thresholdPace: 0 })
    expect(powerWattsStep.power.units).toBe('w')
    expect(powerWattsStep.power.range).toEqual({ start: 165, end: 185 })
  })

  it.each([
    {
      label: 'LTHR fraction (80% -> 70%, threshold 170)',
      metric: 'heartRate',
      input: { value: 0.8, units: 'LTHR' },
      refs: { ftp: 250, lthr: 170, maxHr: 200, thresholdPace: 3.33 },
      expected: { value: 0.7, units: 'LTHR' }
    },
    {
      label: 'LTHR whole percent (80 -> 70, threshold 170)',
      metric: 'heartRate',
      input: { value: 80, units: 'LTHR' },
      refs: { ftp: 250, lthr: 170, maxHr: 200, thresholdPace: 3.33 },
      expected: { value: 70, units: 'LTHR' }
    },
    {
      label: 'LTHR range',
      metric: 'heartRate',
      input: { range: { start: 0.75, end: 0.85 }, units: 'LTHR' },
      refs: { ftp: 250, lthr: 170, maxHr: 200, thresholdPace: 3.33 },
      expected: { range: { start: 0.65, end: 0.75 }, ramp: true, units: 'LTHR' }
    },
    {
      label: 'HR fraction converted via maxHr and lthr',
      metric: 'heartRate',
      input: { value: 0.8, units: 'HR' },
      refs: { ftp: 250, lthr: 170, maxHr: 200, thresholdPace: 3.33 },
      expected: { value: 0.595, units: 'HR' }
    },
    {
      label: '%HR whole percent converted via maxHr and lthr',
      metric: 'heartRate',
      input: { value: 80, units: '%HR' },
      refs: { ftp: 250, lthr: 170, maxHr: 200, thresholdPace: 3.33 },
      expected: { value: 60, units: '%HR' }
    },
    {
      label: '%HR range without maxHr stays in %HR',
      metric: 'heartRate',
      input: { range: { start: 75, end: 85 }, units: '%HR' },
      refs: { ftp: 250, lthr: 170, thresholdPace: 3.33 },
      expected: { range: { start: 65, end: 75 }, ramp: true, units: '%HR' }
    },
    {
      label: 'BPM single value',
      metric: 'heartRate',
      input: { value: 150, units: 'bpm' },
      refs: { ftp: 250, lthr: 170, maxHr: 200, thresholdPace: 3.33 },
      expected: { value: 119, units: 'bpm' }
    },
    {
      label: 'BPM range',
      metric: 'heartRate',
      input: { range: { start: 140, end: 160 }, units: 'bpm' },
      refs: { ftp: 250, lthr: 170, maxHr: 200, thresholdPace: 3.33 },
      expected: { range: { start: 109, end: 129 }, ramp: true, units: 'bpm' }
    },
    {
      label: 'W single value',
      metric: 'power',
      input: { value: 225, units: 'W' },
      refs: { ftp: 250, lthr: 170, thresholdPace: 3.33 },
      expected: { value: 175, units: 'W' }
    },
    {
      label: '%FTP whole percent',
      metric: 'power',
      input: { value: 90, units: '%FTP' },
      refs: { ftp: 250, lthr: 170, thresholdPace: 3.33 },
      expected: { value: 70, units: '%FTP' }
    },
    {
      label: '%FTP fraction range',
      metric: 'power',
      input: { range: { start: 0.8, end: 0.9 }, units: '%FTP' },
      refs: { ftp: 250, lthr: 170, thresholdPace: 3.33 },
      expected: { range: { start: 0.65, end: 0.75 }, ramp: true, units: '%FTP' }
    },
    {
      label: 'pace /km single value',
      metric: 'pace',
      input: { value: 6, units: '/km' },
      refs: { ftp: 0, lthr: 170, thresholdPace: 3.33 },
      expected: { value: 7.15, units: '/km' }
    },
    {
      label: 'pace /km range',
      metric: 'pace',
      input: { range: { start: 5.5, end: 5.0 }, units: '/km' },
      refs: { ftp: 0, lthr: 170, thresholdPace: 3.33 },
      expected: { range: { start: 7.65, end: 6.71 }, ramp: true, units: '/km' }
    },
    {
      label: 'pace /mi single value',
      metric: 'pace',
      input: { value: 8, units: '/mi' },
      refs: { ftp: 0, lthr: 170, thresholdPace: 3.33 },
      expected: { value: 11.51, units: '/mi' }
    },
    {
      label: 'pace /100m single value',
      metric: 'pace',
      input: { value: 1.5, units: '/100m' },
      refs: { ftp: 0, lthr: 170, thresholdPace: 1.0 },
      expected: { value: 2.38, units: '/100m' }
    },
    {
      label: 'pace /500m single value',
      metric: 'pace',
      input: { value: 2, units: '/500m' },
      refs: { ftp: 0, lthr: 170, thresholdPace: 4.0 },
      expected: { value: 2.98, units: '/500m' }
    },
    {
      label: 'pace m/s single value',
      metric: 'pace',
      input: { value: 3.0, units: 'm/s' },
      refs: { ftp: 0, lthr: 170, thresholdPace: 3.33 },
      expected: { value: 2.331, units: 'm/s' }
    },
    {
      label: '%pace whole percent',
      metric: 'pace',
      input: { value: 85, units: '%pace' },
      refs: { ftp: 0, lthr: 170, thresholdPace: 3.33 },
      expected: { value: 70, units: '%pace' }
    },
    {
      label: 'Pace whole-percent range stays in whole-percent scale',
      metric: 'pace',
      input: { range: { start: 75, end: 85 }, units: 'Pace' },
      refs: { ftp: 0, lthr: 170, thresholdPace: 3.33 },
      expected: { range: { start: 65, end: 75 }, ramp: true, units: 'Pace' }
    }
  ])('clamps warmup target back into its own unit: $label', ({ metric, input, refs, expected }) => {
    const step: any = {
      type: 'Warmup',
      durationSeconds: 600,
      primaryTarget: metric,
      [metric]: JSON.parse(JSON.stringify(input))
    }

    applyStepIntentGuard(step, refs)

    expect(step.intent).toBe('warmup')
    expect(step[metric]).toEqual(expected)
  })
})

describe('applyTargetPolicyToStep', () => {
  it('makes strict primary authoritative and removes fallback targets', () => {
    const step: any = {
      type: 'Active',
      primaryTarget: 'heartRate',
      heartRate: { range: { start: 0.73, end: 0.83 }, units: 'LTHR' },
      rpe: 4
    }

    applyTargetPolicyToStep(step, {
      primaryMetric: 'pace',
      fallbackOrder: ['pace', 'heartRate', 'power', 'rpe'],
      strictPrimary: true,
      allowMixedTargetsPerStep: false,
      defaultTargetStyle: 'range',
      preferRangesForSteady: true
    })

    expect(step.primaryTarget).toBe('pace')
    expect(step.pace).toMatchObject({ value: 0.75, units: 'Pace' })
    expect(step.heartRate).toBeUndefined()
    expect(step.rpe).toBeUndefined()
  })

  it('keeps an existing valid step primary when strict primary is disabled', () => {
    const step: any = {
      type: 'Active',
      primaryTarget: 'heartRate',
      heartRate: { value: 0.8, units: 'LTHR' },
      pace: { value: 0.75, units: 'Pace' }
    }

    applyTargetPolicyToStep(step, {
      primaryMetric: 'pace',
      fallbackOrder: ['pace', 'heartRate', 'power', 'rpe'],
      strictPrimary: false,
      allowMixedTargetsPerStep: false,
      defaultTargetStyle: 'range',
      preferRangesForSteady: true
    })

    expect(step.primaryTarget).toBe('heartRate')
    expect(step.heartRate).toMatchObject({ value: 0.8, units: 'LTHR' })
    expect(step.pace).toBeUndefined()
  })
})

describe('normalizeCooldownRampDirection', () => {
  it('reverses increasing cooldown ramp ranges', () => {
    const step: any = {
      type: 'Cooldown',
      power: {
        ramp: true,
        range: { start: 0.5, end: 0.59 }
      }
    }

    normalizeCooldownRampDirection(step)

    expect(step.power.range).toEqual({ start: 0.59, end: 0.5 })
  })
})

describe('normalizeWarmupRampDirection', () => {
  it('reverses decreasing warmup ramp ranges', () => {
    const step: any = {
      type: 'Warmup',
      pace: {
        ramp: true,
        range: { start: 0.78, end: 0.6 }
      }
    }

    normalizeWarmupRampDirection(step)

    expect(step.pace.range).toEqual({ start: 0.6, end: 0.78 })
  })
})

describe('applyTargetFormatPolicyToStep pace warmup normalization', () => {
  const paceZones = [
    { min: 1.25, max: 1.62, name: 'Z1 Easy' },
    { min: 1.62, max: 1.83, name: 'Z2 Endurance' }
  ]
  const refs = {
    ftp: 229,
    lthr: 168,
    maxHr: 185,
    thresholdPace: 2.083,
    hrZones: [],
    powerZones: [],
    paceZones
  }
  const targetFormatPolicy = {
    heartRate: { mode: 'percentLthr' as const, preferRange: true },
    power: { mode: 'percentFtp' as const, preferRange: true },
    pace: { mode: 'percentPace' as const, preferRange: true },
    cadence: { mode: 'rpm' as const }
  }

  it('keeps a widened single value recognisable, also when it is normalized twice', () => {
    const step: any = { type: 'Active', power: { range: { start: 0.88, end: 0.92 }, units: '%' } }
    for (let i = 0; i < 2; i++) {
      applyTargetFormatPolicyToStep(step, targetFormatPolicy, refs)
    }
    expect(step.power.range).toEqual({ start: 0.88, end: 0.92 })
    expect(step.power.ramp).toBeUndefined()
  })

  it('converts mixed m/s and relative warmup pace values into a flat percent range', () => {
    const warmup: any = {
      type: 'Warmup',
      intent: 'warmup',
      primaryTarget: 'pace',
      pace: {
        ramp: true,
        range: { start: 1.25, end: 0.7777244359097455 },
        units: 'Pace'
      }
    }

    applyTargetFormatPolicyToStep(warmup, targetFormatPolicy, refs)

    expect(warmup.pace.ramp).toBe(false)
    expect(warmup.pace.range.start).toBeCloseTo(0.6, 2)
    expect(warmup.pace.range.end).toBeCloseTo(0.778, 2)
  })

  it('flattens cooldown pace ramps when preferRange is enabled', () => {
    const cooldown: any = {
      type: 'Cooldown',
      intent: 'cooldown',
      primaryTarget: 'pace',
      pace: {
        ramp: true,
        range: { start: 1.25, end: 0.7777244359097455 },
        units: 'Pace'
      }
    }

    applyTargetFormatPolicyToStep(cooldown, targetFormatPolicy, refs)

    expect(cooldown.pace.ramp).toBe(false)
    expect(cooldown.pace.range.start).toBeCloseTo(0.6, 2)
    expect(cooldown.pace.range.end).toBeCloseTo(0.778, 2)
  })
})

describe('applyTargetFormatPolicyToStep', () => {
  it('maps pace zone index targets to configured zone bounds in zone mode', () => {
    const step: any = {
      type: 'Active',
      primaryTarget: 'pace',
      pace: { value: 1, units: 'zone' }
    }

    applyTargetFormatPolicyToStep(
      step,
      {
        heartRate: { mode: 'percentLthr', preferRange: true },
        power: { mode: 'percentFtp', preferRange: true },
        pace: { mode: 'zone', preferRange: true },
        cadence: { mode: 'rpm' }
      },
      {
        ftp: 250,
        lthr: 168,
        maxHr: 185,
        thresholdPace: 2.345,
        hrZones: [],
        powerZones: [],
        paceZones: [
          { min: 1.41, max: 1.83, name: 'Z1 Easy' },
          { min: 1.83, max: 2.06, name: 'Z2 Endurance' }
        ]
      }
    )

    expect(step.pace).toMatchObject({
      range: { start: 1.41, end: 1.83 },
      units: 'm/s'
    })
  })

  it('treats ambiguous high Pace values as absolute speed in zone mode', () => {
    const step: any = {
      type: 'Active',
      primaryTarget: 'pace',
      pace: {
        range: { start: 2.44, end: 2.48 },
        units: 'Pace'
      }
    }

    applyTargetFormatPolicyToStep(
      step,
      {
        heartRate: { mode: 'percentLthr', preferRange: true },
        power: { mode: 'percentFtp', preferRange: true },
        pace: { mode: 'zone', preferRange: true },
        cadence: { mode: 'rpm' }
      },
      {
        ftp: 250,
        lthr: 168,
        maxHr: 185,
        thresholdPace: 2.345,
        hrZones: [],
        powerZones: [],
        paceZones: [
          { min: 1.41, max: 1.83, name: 'Z1 Easy' },
          { min: 1.83, max: 2.06, name: 'Z2 Endurance' },
          { min: 2.06, max: 2.23, name: 'Z3 Tempo' },
          { min: 2.23, max: 2.39, name: 'Z4 Threshold' },
          { min: 2.39, max: 2.53, name: 'Z5 VO2' }
        ]
      }
    )

    expect(step.pace).toMatchObject({
      range: { start: 2.39, end: 2.53 },
      units: 'm/s'
    })
  })

  it('preserves explicit percent FTP ranges above 100%', () => {
    const step: any = {
      type: 'Active',
      primaryTarget: 'power',
      power: {
        range: { start: 108, end: 110 },
        units: '%'
      }
    }

    applyTargetFormatPolicyToStep(
      step,
      {
        heartRate: { mode: 'percentLthr', preferRange: true },
        power: { mode: 'percentFtp', preferRange: true },
        pace: { mode: 'percentPace', preferRange: true },
        cadence: { mode: 'rpm' }
      },
      {
        ftp: 290,
        lthr: 168,
        maxHr: 185,
        thresholdPace: 2.345,
        hrZones: [],
        powerZones: [],
        paceZones: []
      }
    )

    expect(step.power).toMatchObject({
      range: { start: 1.08, end: 1.1 },
      units: '%'
    })
  })

  it('converts malformed absolute %pace seconds into /km in absolute pace mode', () => {
    const step: any = {
      type: 'Warmup',
      primaryTarget: 'pace',
      pace: {
        range: { start: 390, end: 420 },
        units: '%pace'
      }
    }

    applyTargetFormatPolicyToStep(
      step,
      {
        heartRate: { mode: 'percentLthr', preferRange: true },
        power: { mode: 'percentFtp', preferRange: true },
        pace: { mode: 'absolutePace', preferRange: true },
        cadence: { mode: 'rpm' }
      },
      {
        ftp: 290,
        lthr: 168,
        maxHr: 185,
        thresholdPace: 4,
        hrZones: [],
        powerZones: [],
        paceZones: []
      }
    )

    expect(step.pace.units).toBe('/km')
    expect(step.pace.range.start).toBeCloseTo(6.5)
    expect(step.pace.range.end).toBeCloseTo(7)
  })

  it('converts malformed absolute %pace minute values into /km in absolute pace mode', () => {
    const step: any = {
      type: 'Cooldown',
      primaryTarget: 'pace',
      pace: {
        range: { start: 7, end: 7 },
        units: '%pace'
      }
    }

    applyTargetFormatPolicyToStep(
      step,
      {
        heartRate: { mode: 'percentLthr', preferRange: true },
        power: { mode: 'percentFtp', preferRange: true },
        pace: { mode: 'absolutePace', preferRange: true },
        cadence: { mode: 'rpm' }
      },
      {
        ftp: 290,
        lthr: 168,
        maxHr: 185,
        thresholdPace: 4,
        hrZones: [],
        powerZones: [],
        paceZones: []
      }
    )

    expect(step.pace.units).toBe('/km')
    expect(step.pace.range.start).toBeCloseTo(7)
    expect(step.pace.range.end).toBeCloseTo(7)
  })
})

describe('resolveWorkoutTargeting', () => {
  it('disables metric-level preferRange when default target style is value', () => {
    const resolved = resolveWorkoutTargeting({
      targetPolicy: {
        primaryMetric: 'power',
        defaultTargetStyle: 'value',
        preferRangesForSteady: true
      },
      targetFormatPolicy: {
        heartRate: { mode: 'percentLthr', preferRange: true },
        power: { mode: 'percentFtp', preferRange: true },
        pace: { mode: 'percentPace', preferRange: true },
        cadence: { mode: 'rpm' }
      }
    })

    expect(resolved.targetPolicy.defaultTargetStyle).toBe('value')
    expect(resolved.targetFormatPolicy.heartRate.preferRange).toBe(false)
    expect(resolved.targetFormatPolicy.power.preferRange).toBe(false)
    expect(resolved.targetFormatPolicy.pace.preferRange).toBe(false)
  })
})

describe('zone range targets', () => {
  const zones = [
    { min: 1, max: 2 },
    { min: 2.1, max: 3 },
    { min: 3.1, max: 4 },
    { min: 4.1, max: 5 }
  ]
  const scaled = (factor: number) =>
    zones.map((zone) => ({ min: zone.min * factor, max: zone.max * factor }))
  const refs = {
    ftp: 400,
    lthr: 160,
    maxHr: 190,
    thresholdPace: 0,
    powerZones: scaled(100),
    hrZones: scaled(40),
    paceZones: zones
  }
  const { targetFormatPolicy } = resolveWorkoutTargeting({
    targetFormatPolicy: { power: { mode: 'watts' }, heartRate: { mode: 'bpm' } }
  })
  const save = (step: any) => {
    applyTargetFormatPolicyToStep(step, targetFormatPolicy, refs)
    return step
  }

  it.each([
    ['power', 'power_zone', { start: 210, end: 400 }],
    ['heartRate', 'hr_zone', { start: 84, end: 160 }],
    ['pace', 'pace_zone', { start: 2.1, end: 4 }]
  ])(
    'saves a %s range of zone 2 to 3 from the start of 2 to the end of 3',
    (metric, units, range) => {
      const step = save({ type: 'Active', [metric]: { range: { start: 2, end: 3 }, units } })

      expect(step[metric].range).toEqual(range)
    }
  )

  it('keeps the direction of a descending ramp', () => {
    const power = { range: { start: 3, end: 2 }, ramp: true, units: 'power_zone' }

    expect(save({ type: 'Cooldown', power }).power.range).toEqual({ start: 400, end: 210 })
  })

  it('keeps a single zone and a zone the athlete has no bounds for', () => {
    const power = { value: 2, units: 'power_zone' }
    const unknown = { range: { start: 4, end: 6 }, units: 'power_zone' }

    expect(save({ type: 'Active', power }).power.range).toEqual({ start: 210, end: 300 })
    expect(save({ type: 'Active', power: unknown }).power).toEqual(unknown)
  })
})

describe('pace unit conversions in applyTargetFormatPolicyToStep', () => {
  const basePolicy = (mode: 'absolutePace' | 'percentPace') => ({
    heartRate: { mode: 'percentLthr' as const, preferRange: false },
    power: { mode: 'percentFtp' as const, preferRange: false },
    pace: { mode, preferRange: false },
    cadence: { mode: 'rpm' as const }
  })

  it('converts %pace percentages (e.g. 95% of 4.0 m/s) instead of dividing by thresholdPace', () => {
    const step: any = {
      type: 'Active',
      primaryTarget: 'pace',
      pace: { value: 95, units: '%pace' }
    }

    applyTargetFormatPolicyToStep(step, basePolicy('absolutePace'), {
      ftp: 250,
      lthr: 168,
      maxHr: 185,
      thresholdPace: 4,
      hrZones: [],
      powerZones: [],
      paceZones: []
    })

    // 95% of 4.0 m/s = 3.8 m/s = 263.16 s/km = 4.39 min/km (not 23.75 m/s = 0.70 min/km)
    expect(step.pace.units).toBe('/km')
    expect(step.pace.value).toBeCloseTo(1000 / (0.95 * 4) / 60, 2)
  })

  it('keeps the speed of a treadmill target expressed in mph', () => {
    const step = { type: 'Active', primaryTarget: 'pace', pace: { value: 7.5, units: 'mph' } }
    applyTargetFormatPolicyToStep(step, basePolicy('percentPace'), {
      ftp: 0,
      lthr: 0,
      maxHr: 0,
      thresholdPace: 4,
      hrZones: [],
      powerZones: [],
      paceZones: []
    })
    expect(step.pace.value).toBeCloseTo(0.8382, 4)
  })

  it('converts /km, /mi, and /100m pace targets accurately in both percentPace and absolutePace modes', () => {
    // 5:00/km = 3.333 m/s; thresholdPace = 4.0 m/s => 0.8333
    const kmStep: any = {
      type: 'Active',
      primaryTarget: 'pace',
      pace: { value: 5, units: '/km' }
    }
    applyTargetFormatPolicyToStep(kmStep, basePolicy('percentPace'), {
      ftp: 0,
      lthr: 0,
      maxHr: 0,
      thresholdPace: 4,
      hrZones: [],
      powerZones: [],
      paceZones: []
    })
    expect(kmStep.pace.value).toBeCloseTo(1000 / 300 / 4, 3)

    // 8:00/mi = 1609.344 / 480 = 3.3528 m/s; thresholdPace = 4.0 m/s => 0.8382
    const miStep: any = {
      type: 'Active',
      primaryTarget: 'pace',
      pace: { value: 8, units: '/mi' }
    }
    applyTargetFormatPolicyToStep(miStep, basePolicy('percentPace'), {
      ftp: 0,
      lthr: 0,
      maxHr: 0,
      thresholdPace: 4,
      hrZones: [],
      powerZones: [],
      paceZones: []
    })
    expect(miStep.pace.value).toBeCloseTo(1609.344 / 480 / 4, 3)

    // 1:45/100m = 1.75 min/100m = 100 / 105 = 0.9524 m/s; CSS = 1.0 m/s => 0.9524
    const swimStep: any = {
      type: 'Active',
      primaryTarget: 'pace',
      pace: { value: 1.75, units: '/100m' }
    }
    applyTargetFormatPolicyToStep(swimStep, basePolicy('percentPace'), {
      ftp: 0,
      lthr: 0,
      maxHr: 0,
      thresholdPace: 1.0,
      hrZones: [],
      powerZones: [],
      paceZones: []
    })
    expect(swimStep.pace.value).toBeCloseTo(100 / 105 / 1.0, 3)
  })
})

describe('heart rate whole-percent normalization in applyTargetFormatPolicyToStep', () => {
  const hrPolicy = (mode: 'bpm' | 'percentMaxHr' | 'percentLthr') => ({
    heartRate: { mode, preferRange: false },
    power: { mode: 'percentFtp' as const, preferRange: false },
    pace: { mode: 'percentPace' as const, preferRange: false },
    cadence: { mode: 'rpm' as const }
  })

  const refs = {
    ftp: 250,
    lthr: 170,
    maxHr: 200,
    thresholdPace: 3.33,
    hrZones: [],
    powerZones: [],
    paceZones: []
  }

  it.each([
    ['HR', { value: 80, units: 'HR' }, 'bpm', { value: 160, units: 'bpm' }],
    ['%HR', { value: 80, units: '%HR' }, 'bpm', { value: 160, units: 'bpm' }],
    ['%HRmax', { value: 80, units: '%HRmax' }, 'bpm', { value: 160, units: 'bpm' }],
    ['maxHr', { value: 80, units: 'maxHr' }, 'bpm', { value: 160, units: 'bpm' }],
    ['LTHR', { value: 80, units: 'LTHR' }, 'bpm', { value: 136, units: 'bpm' }],
    ['%LTHR', { value: 80, units: '%LTHR' }, 'bpm', { value: 136, units: 'bpm' }],
    [
      'HR range',
      { range: { start: 70, end: 80 }, units: 'HR' },
      'bpm',
      { range: { start: 140, end: 160 }, units: 'bpm' }
    ],
    [
      'HR -> percentMaxHr normalizes 80 to 0.8',
      { value: 80, units: 'HR' },
      'percentMaxHr',
      { value: 0.8, units: 'HR' }
    ]
  ])(
    'normalizes whole-percentage %s instead of multiplying by 100x',
    (_label, hr, mode, expected) => {
      const step: any = {
        type: 'Active',
        primaryTarget: 'heartRate',
        heartRate: JSON.parse(JSON.stringify(hr))
      }

      applyTargetFormatPolicyToStep(step, hrPolicy(mode as any), refs)

      expect(step.heartRate).toEqual(expected)
    }
  )
})
