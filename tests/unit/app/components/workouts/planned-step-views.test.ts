// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { nextTick, proxyRefs } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import WorkoutChart from '../../../../../app/components/workouts/WorkoutChart.vue'
import WorkoutRunChart from '../../../../../app/components/workouts/WorkoutRunChart.vue'
import RunView from '../../../../../app/components/workouts/planned/RunView.vue'
import WorkoutStepsEditor from '../../../../../app/components/workouts/planned/WorkoutStepsEditor.vue'
import { computeStructuredWorkoutMetrics } from '../../../../../server/utils/structured-workout-persistence'
import SwimView from '../../../../../app/components/workouts/planned/SwimView.vue'
import WorkoutStepRow from '../../../../../app/components/workouts/planned/WorkoutStepRow.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const t = (key: string) => key
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    useTranslate: () => ({ t: Object.assign(t, { value: t }) }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})

const sportSettings = { ftp: 250, lthr: 170, maxHr: 200, thresholdPace: 3.5 }

async function mount(component: any, props: Record<string, any>) {
  const wrapper = await mountSuspended(component, { props, shallow: true } as any)
  return { wrapper, state: proxyRefs((wrapper as any).setupState) as any }
}

const runChart = (steps: any[], settings: any = sportSettings) =>
  mount(WorkoutRunChart, {
    workout: { type: 'Run', structuredWorkout: { steps } },
    sportSettings: settings,
    preference: 'hr'
  })

describe('heart rate targets in the run chart', () => {
  const step = (heartRate: any) => [{ name: 'A', durationSeconds: 1800, heartRate }]

  it.each([
    ['a fraction of maximum', { value: 0.8, units: 'HR' }, '80% max HR', '160 bpm', 160 / 170],
    ['a percentage of maximum', { value: 80, units: 'HR' }, '80% max HR', '160 bpm', 160 / 170],
    [
      'a range of maximum',
      { range: { start: 0.7, end: 0.8 }, units: 'HR' },
      '70-80% max HR',
      '140-160 bpm',
      150 / 170
    ],
    ['a fraction of threshold', { value: 0.9, units: 'LTHR' }, '90% LTHR', '153 bpm', 0.9],
    ['a percentage of threshold', { value: 90, units: 'LTHR' }, '90% LTHR', '153 bpm', 0.9],
    ['bpm', { value: 150, units: 'bpm' }, '88% LTHR', '150 bpm', 150 / 170]
  ])('reads %s', async (_name, target, label, bpm, share) => {
    const { state } = await runChart(step(target))
    const [drawn] = state.normalizedSteps

    expect(state.getStepIntensityLabel(drawn)).toBe(label)
    expect(state.getStepBpmLabel(drawn)).toBe(bpm)
    expect(state.getStepIntensity(drawn)).toBeCloseTo(share)
    expect(state.estimateStepSpeedMps(drawn)).toBeCloseTo(share * 3.5)
    const zone = state.zoneDistribution.find((z: any) => z.duration > 0)
    expect(share <= zone.max).toBe(true)
  })

  it('gives no bpm for a share of an unknown maximum', async () => {
    const { state } = await runChart(step({ value: 0.8, units: 'HR' }), {
      ...sportSettings,
      maxHr: 0
    })
    expect(state.getStepBpmLabel(state.normalizedSteps[0])).toBeNull()
  })
})

describe('steps planned by distance', () => {
  const pace = { value: 3.33, units: 'm/s' }
  const steps = [
    {
      reps: 4,
      steps: [
        { name: 'Work', distance: 1000, pace },
        { name: 'Easy', type: 'Rest', durationSeconds: 120 }
      ]
    }
  ]

  it('take time in the run chart', async () => {
    const { state } = await runChart(steps)
    expect(state.totalDuration).toBe(4 * (300 + 120))
  })

  it('take time in the ride chart', async () => {
    const { state } = await mount(WorkoutChart, {
      workout: { type: 'Ride', structuredWorkout: { steps: [{ distance: 5000 }] } }
    })
    expect(state.totalDuration).toBe(600)
  })

  it.each([
    ['Swim', { distance: 650 }, {}],
    ['TrailRun', { distance: 3000, pace: { value: 3, units: 'm/s' } }, {}],
    ['Ride', { distance: 5000 }, {}]
  ])(
    'take as long in the chart and the editor as when saved (%s)',
    async (type, step, settings) => {
      const saved = computeStructuredWorkoutMetrics(
        { steps: [step] },
        {
          refs: { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 0 },
          fallbackOrder: ['power', 'heartRate', 'pace', 'rpe'],
          workoutType: type
        }
      ).durationSec
      const chart = await mount(WorkoutChart, {
        workout: { type, structuredWorkout: { steps: [step] } }
      })
      const editor = await mount(WorkoutStepsEditor, {
        steps: [step],
        workoutType: type,
        sportSettings: settings
      })
      expect(chart.state.totalDuration).toBe(saved)
      expect(editor.state.totalDuration).toBe(saved)
    }
  )
})

it.each([
  ['chart', WorkoutChart],
  ['run chart', WorkoutRunChart]
])('keeps the editor open in the %s after the last step is removed', async (_name, component) => {
  const { wrapper } = await mount(component, {
    workout: { structuredWorkout: { steps: [{ name: 'A', durationSeconds: 60 }] } },
    allowEdit: true,
    stepsTab: 'edit'
  })
  const editor = () => wrapper.findComponent({ name: 'WorkoutStepsEditor' })
  ;(editor() as any).vm.$emit('update:steps', [])
  await nextTick()

  expect(editor().exists()).toBe(true)
})

it('reads a share of the maximum heart rate in the editor against the threshold', async () => {
  const { state } = await mount(WorkoutStepsEditor, {
    steps: [{ durationSeconds: 60, heartRate: { value: 0.85, units: 'HR' } }],
    sportSettings,
    preference: 'hr'
  })
  expect(state.editedSteps[0]._intensityStartPct).toBe(100)
})

it('cannot save a workout without steps', async () => {
  const { wrapper, state } = await mount(WorkoutStepsEditor, {
    steps: [{ name: 'A', durationSeconds: 60 }]
  })
  const save = () => wrapper.findAllComponents({ name: 'UButton' }).at(-1)!
  expect(save().props('disabled')).toBeFalsy()
  state.removeStep(0)
  await nextTick()
  expect(save().props('disabled')).toBe(true)
})

it('keeps imported repeats when a step is renamed', async () => {
  for (const alias of ['repeat', 'intervals']) {
    const { wrapper, state } = await mount(WorkoutStepRow, {
      step: { name: 'A', [alias]: 4, durationSeconds: 300 },
      index: 0,
      count: 1,
      depth: 0,
      metric: 'power'
    })
    state.localName = 'B'
    state.emitUpdate()

    const [updated] = wrapper.emitted('update:step')!.at(-1) as any[]
    expect(updated.reps).toBe(4)
    expect(updated).not.toHaveProperty(alias)
  }
})

it('lists the repeated work of a swim once, with its count', async () => {
  const { wrapper } = await mount(SwimView, {
    workout: {
      structuredWorkout: {
        steps: [
          {
            name: 'Main',
            repeat: 8,
            distance: 800,
            steps: [
              { name: 'Swim', distance: 100 },
              { name: 'Recover', durationSeconds: 20 }
            ]
          },
          { name: 'Kick', reps: 4, distance: 50 }
        ]
      }
    }
  })
  const text = wrapper.text().replace(/\s+/g, ' ')

  expect(text).toContain('8 × Main')
  expect(text).toContain('100 m')
  expect(text).toContain('20s')
  expect(text).toContain('4 × Kick')
  expect(text.match(/Swim/g)).toHaveLength(1)
  expect(text).not.toContain('800 m')
})

it('estimates the distance of a heart rate interval in the run summary', async () => {
  const distance = async (heartRate: any) => {
    const { state } = await mount(RunView, {
      workout: {
        type: 'Run',
        structuredWorkout: { steps: [{ durationSeconds: 1000, heartRate }] }
      },
      sportSettings
    })
    return state.totalDistance
  }
  expect(await distance({ value: 0.85, units: 'HR' })).toBe(3500)
  expect(await distance({ value: 150, units: 'bpm' })).toBe(3088)
})

describe('heart rate numbers in the run chart without a threshold heart rate', () => {
  const read = async (heartRate: any, settings: any = { maxHr: 200 }) => {
    const { state } = await runChart([{ name: 'A', durationSeconds: 600, heartRate }], settings)
    const [drawn] = state.normalizedSteps
    return [
      state.getStepIntensityLabel(drawn),
      state.getStepBpmLabel(drawn),
      state.getHrZoneLabel(drawn)
    ]
  }

  it('shows no bpm for a share of the threshold, with or without a maximum', async () => {
    const target = { value: 0.9, units: 'LTHR' }
    expect((await read(target)).slice(0, 2)).toEqual(['90% LTHR', null])
    expect((await read(target, {})).slice(0, 2)).toEqual(['90% LTHR', null])
  })

  it('shows written bpm as written', async () => {
    expect(await read({ value: 150, units: 'bpm' })).toEqual(['150 bpm', null, '150 bpm'])
  })

  it('keeps the bpm that follows from the maximum', async () => {
    expect(await read({ value: 0.8, units: 'HR' })).toEqual(['80% max HR', '160 bpm', '80% max HR'])
  })

  it('makes up no bpm for a zone without limits', async () => {
    expect((await read({ value: 2, units: 'hr_zone' }, {}))[1]).toBeNull()
  })
})

it('times swim distances in the editor at swimming pace', async () => {
  const steps = [{ name: '100s', reps: 10, distance: 100, targetSplit: '2:00/100m' }]
  const swim = await mount(SwimView, {
    workout: { type: 'Swim', structuredWorkout: { steps } },
    stepsTab: 'edit'
  })
  const editor = swim.wrapper.findComponent(WorkoutStepsEditor)
  const { state } = await mount(WorkoutStepsEditor, editor.props() as any)

  expect(state.totalDuration).toBe(1200)
})

describe('the pace of a swim step', () => {
  const show = async (step: any, settings: any = sportSettings) => {
    const { wrapper } = await mount(SwimView, {
      workout: { type: 'Swim', structuredWorkout: { steps: [{ distance: 100, ...step }] } },
      sportSettings: settings
    })
    return wrapper.text().replace(/\s+/g, ' ')
  }

  it('is shown as written', async () => {
    expect(await show({ reps: 4, targetSplit: '2:00/100m' })).toContain('2:00/100m')
  })

  it('is shown per 100 m when it is stored as a speed', async () => {
    const pace = { rangeMps: { min: 0.8, max: 1 }, units: 'm/s' }
    expect(await show({ pace })).toContain('1:40-2:05/100m')
    expect(await show({ pace: { value: 1, units: 'Pace' } }, { thresholdPace: 1.25 })).toContain(
      '1:20/100m'
    )
  })

  it('is not repeated next to a description that names it', async () => {
    const text = await show({ targetSplit: '2:00/100m', description: 'Hold 2:00/100m' })
    expect(text.match(/2:00/g)).toHaveLength(1)
  })

  it('is that of its CSS percentage, with the stroke and the equipment', async () => {
    const step = { cssPercent: 1, stroke: 'Back', equipment: ['Fins'] }
    const text = await show(step, { thresholdPace: 1 })
    expect(text).toContain('1:40/100m')
    expect(text).toContain('Back, Fins')
    expect(text).not.toContain('view_steady')
    expect(await show(step, {})).toContain('100% CSS')
  })

  it('leaves a step without one as steady', async () => {
    expect(await show({})).toContain('view_steady')
  })
})

describe('zones of a planned step', () => {
  const editorZone = async (step: any, metric: string, settings: any) => {
    const { state } = await mount(WorkoutStepRow, {
      step,
      index: 0,
      count: 1,
      depth: 0,
      metric,
      sportSettings: settings
    })
    return state.zoneName
  }
  const chartZone = (state: any) => state.zoneDistribution.find((z: any) => z.duration > 0)?.name

  it('are the same in the editor and the chart of a run by power without own zones', async () => {
    const power = { range: { start: 0.73, end: 0.77 }, units: '%' }
    const { state } = await runChart([{ durationSeconds: 1800, power }], { ftp: 250 })
    expect(chartZone(state)).toBe('Z2')
    const step = { power, _intensityStartPct: 73, _intensityEndPct: 77 }
    expect(await editorZone(step, 'power', { ftp: 250 })).toBe('Z2')
  })

  it('are the own power zones on a run by power', async () => {
    const settings = {
      ftp: 200,
      powerZones: [
        { min: 0, max: 100 },
        { min: 101, max: 130 },
        { min: 131, max: 170 }
      ]
    }
    const power = { value: 0.7, units: '%' }
    const { state } = await runChart([{ durationSeconds: 1800, power }], settings)
    expect(chartZone(state)).toBe('Z3')
  })

  it('are the own heart rate zones on a ride by heart rate', async () => {
    const { state } = await mount(WorkoutChart, {
      workout: {
        type: 'Ride',
        structuredWorkout: {
          steps: [{ durationSeconds: 1800, heartRate: { value: 145, units: 'bpm' } }]
        }
      },
      sportSettings: {
        ftp: 250,
        powerZones: [{ min: 0, max: 400 }],
        lthr: 170,
        hrZones: [
          { min: 0, max: 130 },
          { min: 131, max: 150 },
          { min: 151, max: 190 }
        ]
      }
    })
    expect(chartZone(state)).toBe('Z2')
    const [zone] = state.usedZones
    expect(state.getZoneSegmentTooltip(zone)).toContain('(chart_hr)')
  })
})

it('draws a run by speed in m/s when the threshold pace is unknown', async () => {
  const { state } = await runChart(
    [{ durationSeconds: 600, pace: { value: 3.2, units: 'm/s' } }],
    {}
  )
  expect(state.isAbsoluteScale).toBe(true)
  expect(state.yAxisLabels[0]).toBe(3.5)
  expect(state.getStepIntensity(state.normalizedSteps[0])).toBe(3.2)
  expect(state.usedZones).toEqual([])
})

it('names an imported speed of a swim as a speed when the threshold pace is unknown', async () => {
  const label = async (pace: object, thresholdPace?: number) => {
    const { state } = await mount(WorkoutChart, {
      workout: {
        type: 'Swim',
        structuredWorkout: { steps: [{ durationSeconds: 600, pace: { ...pace, units: 'm/s' } }] }
      },
      sportSettings: { thresholdPace }
    })
    return state.formatPowerTarget(state.normalizedSteps[0])
  }
  expect(await label({ value: 1.25 })).toBe('1.25 m/s')
  expect(await label({ range: { start: 1, end: 1.25 } })).toBe('1.00-1.25 m/s')
  expect(await label({ value: 1.25 }, 1.25)).toBe('100% Pace')
})

describe('a steady target range in the editor', () => {
  const mountRange = () =>
    mount(WorkoutStepRow, {
      step: {
        type: 'Active',
        durationSeconds: 600,
        power: { range: { start: 0.7, end: 0.8 }, units: '%' },
        _intensityStartPct: 70,
        _intensityEndPct: 80
      },
      index: 0,
      count: 1,
      depth: 0,
      metric: 'power',
      sportSettings
    })
  const last = (wrapper: any) => wrapper.emitted('update:step').at(-1)[0]

  it('keeps its upper end when the lower one changes', async () => {
    const { wrapper, state } = await mountRange()
    state.localIntensityStart = 72
    state.handleIntensityStartChange()
    expect(last(wrapper).power).toEqual({
      range: { start: 0.72, end: 0.8 },
      ramp: false,
      units: '%'
    })
  })

  it('stays a range when both ends are equal for a moment', async () => {
    const { wrapper, state } = await mountRange()
    state.localIntensityStart = 80
    state.handleIntensityStartChange()
    await wrapper.setProps({ step: last(wrapper) } as any)
    state.localIntensityStart = 75
    state.handleIntensityStartChange()
    expect(last(wrapper).power.range).toEqual({ start: 0.75, end: 0.8 })
  })
})

describe('the metric of the step editor', () => {
  const open = async (workoutType: string, steps: any[], props: any = {}) =>
    (await mount(WorkoutStepsEditor, { steps, workoutType, ...props })).state
  const metricsOf = (state: any) => state.metricOptions.map(({ value }: any) => value)

  it('is never power on a swim without targets', async () => {
    const steps = [{ type: 'Active', name: 'Easy', distance: 400 }]
    const state = await open('Swim', steps, { preference: 'power', sportSettings })
    expect(state.activeMetric).toBe('pace')
    expect(metricsOf(state)).toEqual(['hr', 'pace'])
    state.addStep()
    expect(state.editedSteps[1]).toMatchObject({ primaryTarget: 'pace' })
    expect(state.editedSteps[1]).not.toHaveProperty('power')
  })

  it('adds an open step without a threshold pace', async () => {
    const state = await open('Swim', [{ type: 'Active', distance: 400 }])
    state.addStep()
    for (const key of ['power', 'pace', 'primaryTarget']) {
      expect(state.editedSteps[1]).not.toHaveProperty(key)
    }
  })

  it('is found behind a set without targets', async () => {
    const heartRate = { value: 1, units: 'LTHR' }
    const steps = [
      { reps: 2, steps: [{ distance: 50 }] },
      { distance: 50, heartRate }
    ]
    expect((await open('Swim', steps)).activeMetric).toBe('hr')
  })

  it('can be any for a run, and power where it is stored', async () => {
    const power = { value: 0.7, units: '%' }
    const steps = [{ durationSeconds: 60, power, primaryTarget: 'power' }]
    expect(metricsOf(await open('Run', steps))).toEqual(['power', 'hr', 'pace'])
    expect(metricsOf(await open('Swim', steps))).toEqual(['power', 'hr', 'pace'])
  })
})

it('names every zone of a pace target in the run chart', async () => {
  const paceZones = [
    { min: 1.8, max: 2.5 },
    { min: 2.5, max: 3 },
    { min: 3, max: 3.5 }
  ]
  const label = async (min: number, max: number) => {
    const pace = { rangeMps: { min, max }, range: { start: min, end: max }, units: 'm/s' }
    const steps = [{ type: 'Active', durationSeconds: 600, pace }]
    const { state } = await runChart(steps, { ...sportSettings, paceZones })
    return state.getPaceLabel(state.normalizedSteps[0])
  }
  expect(await label(2.5, 3.5)).toBe('Z2-3 chart_pace')
  expect(await label(2.5, 3)).toBe('Z2 chart_pace')
})
