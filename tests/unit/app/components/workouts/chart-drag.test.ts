// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { nextTick, proxyRefs } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import WorkoutStepsEditor from '../../../../../app/components/workouts/planned/WorkoutStepsEditor.vue'
import SwimView from '../../../../../app/components/workouts/planned/SwimView.vue'
import WorkoutChart from '../../../../../app/components/workouts/WorkoutChart.vue'
import WorkoutRunChart from '../../../../../app/components/workouts/WorkoutRunChart.vue'

vi.mock('@tolgee/vue', async () => {
  const { ref } = await import('vue')
  return { useTranslate: () => ({ t: ref((key: string) => key) }) }
})

const sportSettings = { ftp: 250, lthr: 160, thresholdPace: 4 }
const pace = {
  metric: 'pace',
  kind: 'relative',
  relativeToThreshold: { min: 0.75, max: 0.75 },
  rangeMps: { min: 3, max: 3 },
  range: { start: 3, end: 3 },
  units: 'm/s'
}

async function mountChart(component: any, steps: any[], settings: any = sportSettings) {
  const wrapper = await mountSuspended(component, {
    props: { workout: { steps }, sportSettings: settings, allowEdit: true, stepsTab: 'view' },
    shallow: true,
    global: { stubs: { WorkoutStepsEditor: false } }
  } as any)
  return { wrapper, state: proxyRefs((wrapper as any).setupState) as any }
}

const editorState = (wrapper: any) =>
  (wrapper.findComponent(WorkoutStepsEditor) as any).vm.$.setupState

/** Drags the top of a bar by a share of the chart's height. */
async function drag({ wrapper, state }: any, index: number, share: number) {
  const chart = { getBoundingClientRect: () => ({ top: 0, height: 100 }) }
  const event = (clientY: number) => ({
    clientY,
    preventDefault: () => {},
    currentTarget: { closest: () => chart }
  })
  state.handleHandleMouseDown(event(50), state.normalizedSteps[index])
  await wrapper.setProps({ stepsTab: 'edit' })
  state.handleGlobalMouseMove(event(50 - share * 50))
  await nextTick()
  state.handleGlobalMouseMove(event(50 - share * 100))
  state.handleGlobalMouseUp()
  await nextTick()
  await nextTick()
}

it.each([WorkoutChart, WorkoutRunChart])(
  'edits the steps with the thresholds that the chart and the exports use',
  async (component) => {
    const wrapper = await mountSuspended(
      component as any,
      {
        props: {
          workout: {
            type: 'Ride',
            structuredWorkout: {
              steps: [{ durationSeconds: 600, power: { value: 208, units: 'w' } }]
            },
            lastGenerationSettingsSnapshot: { thresholds: { ftp: 260 }, zones: { power: [] } }
          },
          sportSettings: { ftp: 300 },
          allowEdit: true,
          stepsTab: 'edit'
        },
        shallow: true,
        global: { stubs: { WorkoutStepsEditor: false } }
      } as any
    )
    expect((wrapper.findComponent(WorkoutStepsEditor) as any).props('sportSettings').ftp).toBe(260)
    // A save stores the share, which the export turns back into 208 W of the captured 260 W
    expect(editorState(wrapper).editedSteps[0]._intensityStartPct).toBe(80)
  }
)

async function save(wrapper: any) {
  editorState(wrapper).saveChanges()
  await nextTick()
  return wrapper.emitted('save').at(-1)[0]
}

describe('dragging a chart bar', () => {
  it('saves the dragged intensity together with edits in the list', async () => {
    const chart = await mountChart(WorkoutChart, [
      { name: 'A', type: 'Active', durationSeconds: 600, power: { value: 0.8, units: '%' } },
      { name: 'B', type: 'Active', durationSeconds: 300, power: { value: 0.5, units: '%' } }
    ])
    await drag(chart, 0, 0.1)
    const editor = editorState(chart.wrapper)
    const dragged = chart.state.normalizedSteps[0].power.value
    expect(dragged).toBeGreaterThan(0.85)

    editor.updateStep(1, { ...editor.editedSteps[1], name: 'Renamed' })
    await nextTick()
    await nextTick()
    await drag(chart, 1, 0.1)

    const saved = await save(chart.wrapper)
    expect(saved[0].power.value).toBeCloseTo(dragged)
    expect(saved[1].name).toBe('Renamed')
    expect(saved[1].power.value).toBeGreaterThan(0.55)
    expect(Object.keys(saved[0]).some((key) => key.startsWith('_'))).toBe(false)
  })

  it('changes the step before a wall rest, and saves no rest of its own', async () => {
    const chart = await mountChart(WorkoutChart, [
      {
        name: 'A',
        type: 'Active',
        durationSeconds: 100,
        restSeconds: 20,
        power: { value: 0.8, units: '%' }
      },
      { name: 'B', type: 'Active', durationSeconds: 300, power: { value: 0.5, units: '%' } }
    ])
    expect(chart.state.normalizedSteps).toHaveLength(3)
    await drag(chart, 0, 0.1)
    await drag(chart, 2, 0.1)

    const saved = await save(chart.wrapper)
    expect(saved).toHaveLength(2)
    expect(saved[0].restSeconds).toBe(20)
    expect(saved[0].power.value).toBeGreaterThan(0.85)
    expect(saved[1].power.value).toBeGreaterThan(0.55)
  })

  it('keeps the scale of the durations', async () => {
    const chart = await mountChart(WorkoutChart, [
      { name: 'A', type: 'Active', durationSeconds: 600, power: { value: 0.8, units: '%' } }
    ])
    await chart.wrapper.setProps({ stepsTab: 'edit' })
    const editor = editorState(chart.wrapper)
    editor.durationFactor = 1.5
    editor.applyScaling()
    await nextTick()
    await nextTick()
    await drag(chart, 0, 0.1)
    editor.durationFactor = 2
    editor.applyScaling()

    expect((await save(chart.wrapper))[0].durationSeconds).toBe(1200)
  })

  it('forgets the draft when editing is cancelled', async () => {
    const chart = await mountChart(WorkoutChart, [
      { name: 'A', type: 'Active', durationSeconds: 600, power: { value: 0.8, units: '%' } }
    ])
    await drag(chart, 0, 0.1)
    await chart.wrapper.setProps({ stepsTab: 'view' })
    await chart.wrapper.setProps({ stepsTab: 'edit' })

    expect((await save(chart.wrapper))[0].power.value).toBe(0.8)
  })

  it('writes a run in the unit of its target', async () => {
    const bpm = { value: 128, units: 'bpm' }
    const run = (target: any) => [{ name: 'A', type: 'Active', durationSeconds: 600, ...target }]

    const paced = await mountChart(WorkoutRunChart, run({ pace }))
    await drag(paced, 0, 0.1)
    const [byPace] = await save(paced.wrapper)
    expect(byPace.pace.rangeMps.max).toBeGreaterThan(3.3)
    expect(byPace.pace.rangeMps.max).toBeLessThan(4)
    expect(byPace.pace.relativeToThreshold.max).toBeCloseTo(byPace.pace.rangeMps.max / 4)

    const heart = await mountChart(WorkoutRunChart, run({ heartRate: bpm }))
    await drag(heart, 0, 0.1)
    const [byHeart] = await save(heart.wrapper)
    expect(byHeart.heartRate.value).toBeGreaterThan(140)
    expect(byHeart.heartRate.value).toBeLessThan(165)
  })

  it.each([
    ['percent', { value: 75, units: '%' }, 75, 1, '%'],
    ['a share', { value: 0.75, units: '%' }, 0.75, 0.01, '%'],
    ['watts', { value: 200, units: 'W' }, 200, 2.5, '%'],
    ['watts without an FTP', { value: 200, units: 'W' }, 200, 1, '']
  ])('writes the power of a run in %s', async (name, power, before, perPercent, unit) => {
    const settings = name.includes('without') ? { ...sportSettings, ftp: 0 } : sportSettings
    const chart = await mountChart(
      WorkoutRunChart,
      [{ name: 'A', type: 'Active', durationSeconds: 600, power }],
      settings
    )
    const top = chart.state.yAxisLabels[0]
    expect(top).toBeGreaterThan(unit ? 100 : 200)
    expect(top).toBeLessThan(unit ? 150 : 250)
    expect(chart.state.isAbsoluteScale).toBe(!unit)

    await drag(chart, 0, 0.1)
    const { value } = (await save(chart.wrapper))[0].power
    expect(value).toBeGreaterThan(before)
    expect(value).toBeLessThan(before * 1.25)
    expect(perPercent < 1 ? value : Math.round(value)).toBeCloseTo(value, 9)
    expect(perPercent < 1 ? Math.round(value * 100) / 100 : value).toBe(value)
  })

  it('does not drag a zone', async () => {
    const zone = { value: 2, units: 'hr_zone' }
    const { state } = await mountChart(
      WorkoutRunChart,
      [{ name: 'A', type: 'Active', durationSeconds: 600, heartRate: zone }],
      {
        ...sportSettings,
        hrZones: [
          { min: 90, max: 120 },
          { min: 121, max: 140 }
        ]
      }
    )
    expect(state.canDrag(state.normalizedSteps[0])).toBe(false)
  })
})

describe('while a structure is being saved', () => {
  const steps = [{ name: 'A', type: 'Active', durationSeconds: 600 }]
  it.each([
    ['chart', WorkoutChart, { steps }],
    ['run chart', WorkoutRunChart, { steps }],
    ['swim view', SwimView, { structuredWorkout: { steps } }]
  ])('the %s tells its editor', async (_name, component: any, workout) => {
    const wrapper = await mountSuspended(component, {
      props: { workout, allowEdit: true, stepsTab: 'edit', saving: true },
      shallow: true
    } as any)
    expect((wrapper.findComponent(WorkoutStepsEditor) as any).props('saving')).toBe(true)
  })
})

describe('a single step with its own repeats', () => {
  it.each([
    ['chart', WorkoutChart],
    ['run chart', WorkoutRunChart]
  ])('is drawn once per repeat in the %s', async (_name, component) => {
    const { state } = await mountChart(component, [
      { name: 'A', type: 'Active', reps: 5, durationSeconds: 60, power: { value: 1, units: '%' } }
    ])
    expect(state.normalizedSteps).toHaveLength(5)
    expect(state.totalDuration).toBe(300)
  })
})

it('takes the top of a descending ramp for the maximum and the scale', async () => {
  const ramp = { durationSeconds: 600, ramp: true, power: { range: { start: 1.3, end: 0.6 } } }
  const { state } = await mountChart(WorkoutChart, [ramp])

  expect(state.maxPower).toBe(1.3)
  expect(state.chartMaxPower).toBeGreaterThanOrEqual(1.3)

  const run = await mountChart(WorkoutRunChart, [ramp])
  expect(run.state.chartMaxPower).toBeGreaterThanOrEqual(1.3)
})

it.each([WorkoutChart, WorkoutRunChart])(
  'fills the bar of a range written from high to low up to its lower end',
  async (component) => {
    const step = { durationSeconds: 600, power: { range: { start: 0.9, end: 0.6 } } }
    const { state } = await mountChart(component, [step])
    const { height } = state.getStepBarStyle(state.normalizedSteps[0])
    expect(parseFloat(height)).toBeCloseTo((0.6 / state.chartMaxPower) * 100)
  }
)

it.each([WorkoutChart, WorkoutRunChart])('calls an open step open', async (component) => {
  const { state } = await mountChart(component, [
    { type: 'Active', durationSeconds: 300, power: { value: 0.7 } },
    { type: 'Rest' }
  ])

  expect(state.formatStepDuration(state.normalizedSteps[1])).toBe('chart_step_open')
  expect(state.formatStepDuration(state.normalizedSteps[0])).not.toBe('chart_step_open')
})

it('writes a pace just under ten minutes as ten minutes', async () => {
  const speed = 1000 / 599.8
  const step = { durationSeconds: 120, pace: { value: speed, units: 'm/s' } }
  const { state } = await mountChart(WorkoutChart, [step, step], { thresholdPace: 1.6 })
  expect(state.getAvgValue(state.normalizedSteps[0])).toBe('10:00')
})

it('names no recovery target where the recoveries differ', async () => {
  const at = (durationSeconds: number, value: number) => ({
    durationSeconds,
    power: { value, units: 'w' }
  })
  const chart = (second: number) =>
    mountChart(WorkoutChart, [
      at(300, 250),
      at(120, 100),
      at(300, 250),
      at(120, second),
      at(300, 250)
    ])
  expect((await chart(100)).state.mainSet.rest).toBe('chart_main_set_rest')
  expect((await chart(175)).state.mainSet.rest).toBeNull()
})
