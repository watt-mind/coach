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
