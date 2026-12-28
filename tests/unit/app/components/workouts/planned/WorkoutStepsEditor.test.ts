// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'

import {
  confirmStructureDiscard,
  hasStructureDraft
} from '../../../../../../app/utils/structure-draft'
import { computeStructuredWorkoutMetrics } from '../../../../../../server/utils/structured-workout-persistence'
import StructureActions from '../../../../../../app/components/workouts/planned/StructureActions.vue'
import WorkoutStepRow from '../../../../../../app/components/workouts/planned/WorkoutStepRow.vue'
import WorkoutStepsEditor from '../../../../../../app/components/workouts/planned/WorkoutStepsEditor.vue'

vi.mock('@tolgee/vue', async () => {
  const en: Record<string, string> = (
    await import('../../../../../../app/i18n/en/planned-workout.json')
  ).default
  // Templates call t(key); the script calls t.value(key).
  const translate = (key: string) => en[key] ?? key
  return {
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})

vi.mock('vuedraggable', () => ({
  default: defineComponent({
    props: { modelValue: { type: Array, default: () => [] } },
    setup(props, { slots }) {
      return () =>
        h(
          'div',
          (props.modelValue as any[]).map((element, index) => slots.item?.({ element, index }))
        )
    }
  })
}))

vi.mock('../../../../../../app/composables/useDistanceUnits', () => ({
  useDistanceUnits: () => ({ units: { value: 'Kilometers' } })
}))

const UInput = defineComponent({
  props: ['modelValue', 'modelModifiers', 'placeholder', 'type'],
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () =>
      h('input', {
        value: props.modelValue,
        placeholder: props.placeholder,
        onInput: (event: any) => emit('update:modelValue', event.target.value)
      })
  }
})

const step = (name: string, extra: Record<string, unknown>) => ({
  type: 'Active',
  name,
  power: { value: 0.8, units: '%' },
  ...extra
})

const steps = [
  step('Sprint', { durationSeconds: 20 }),
  step('Surge', { duration: 45 }),
  {
    type: 'Active',
    name: 'Set',
    reps: 3,
    steps: [step('Over', { durationSeconds: 90, duration: 90 })]
  },
  step('Steady', { durationSeconds: 300 })
]

const mountEditor = (props: Record<string, unknown> = {}) =>
  mount(WorkoutStepsEditor, {
    props: { steps, ...props },
    global: {
      stubs: {
        UInput,
        UModal: true,
        UAlert: true,
        UButton: true,
        USelect: true,
        USlider: true,
        UIcon: true,
        UDropdownMenu: true
      }
    }
  })

async function save(wrapper: ReturnType<typeof mountEditor>) {
  ;(wrapper.vm as any).saveChanges()
  await nextTick()
  return wrapper.emitted('save')!.at(-1)![0] as any[]
}

const seconds = (saved: any[]) => [
  saved[0].durationSeconds,
  saved[1].durationSeconds ?? saved[1].duration,
  saved[2].steps[0].durationSeconds,
  saved[3].durationSeconds
]

const nameInputs = (wrapper: ReturnType<typeof mountEditor>) =>
  wrapper.findAll('input[placeholder="Step name"]')

describe('WorkoutStepsEditor durations', () => {
  it('keeps exact seconds when other fields are edited', async () => {
    const wrapper = mountEditor()
    for (const name of ['Sprint', 'Surge', 'Set', 'Over', 'Steady']) {
      const input = nameInputs(wrapper).find((i) => (i.element as HTMLInputElement).value === name)!
      await input.setValue(`${name} edited`)
    }

    const saved = await save(wrapper)

    expect(saved[2].steps[0].name).toBe('Over edited')
    expect(seconds(saved)).toEqual([20, 45, 90, 300])
    expect(saved[0]).not.toHaveProperty('_durationMin')
  })

  it('applies an edited duration and keeps scaled seconds through later edits', async () => {
    const wrapper = mountEditor()
    const duration = wrapper
      .findAll('input')
      .find((i) => (i.element as HTMLInputElement).value === '0.33')!
    await duration.setValue('0.5')
    expect((await save(wrapper))[0]).toMatchObject({ durationSeconds: 30, duration: 30 })

    const vm = wrapper.vm as any
    vm.durationFactor = 1.5
    vm.applyScaling()
    await nextTick()
    await nameInputs(wrapper)[0]!.setValue('Sprint scaled')

    expect(seconds(await save(wrapper))).toEqual([45, 68, 135, 450])
  })

  it('keeps every step when one is edited and scaled after a move', async () => {
    const wrapper = mountEditor()
    const vm = wrapper.vm as any
    const row = wrapper.findAllComponents(WorkoutStepRow)[1]!
    row.vm.$emit('move', 0)
    await nextTick()
    await nameInputs(wrapper)[0]!.setValue('Surge edited')
    vm.durationFactor = 2
    vm.applyScaling()

    expect((await save(wrapper)).map(({ name }) => name)).toEqual([
      'Surge edited',
      'Sprint',
      'Set',
      'Steady'
    ])
  })
})

describe('WorkoutStepsEditor scaling', () => {
  const scale = async (wrapper: ReturnType<typeof mountEditor>, factor: number) => {
    const vm = wrapper.vm as any
    vm.durationFactor = factor
    vm.applyScaling()
    await nextTick()
  }

  it('keeps what was renamed, added and removed at another scale', async () => {
    const wrapper = mountEditor()
    await scale(wrapper, 1.5)
    await nameInputs(wrapper)[0]!.setValue('Renamed')
    ;(wrapper.vm as any).removeStep(1)
    ;(wrapper.vm as any).addStep()
    await scale(wrapper, 1.6)

    const saved = await save(wrapper)
    expect(saved.map(({ name }) => name)).toEqual(['Renamed', 'Set', 'Steady', 'New Step'])
    expect(saved[0].durationSeconds).toBe(32)

    ;(wrapper.vm as any).resetSteps()
    expect((await save(wrapper)).map(({ name }) => name)).toHaveLength(4)
    expect((await save(wrapper))[0].durationSeconds).toBe(20)
  })
})

describe('WorkoutStepsEditor nested heart rate steps', () => {
  it.each(['add-after', 'add-nested'])('saves a target for a step from %s', async (event) => {
    const wrapper = mountEditor({ preference: 'hr' })
    const child = wrapper
      .findAllComponents(WorkoutStepRow)
      .find((row) => (row.props() as any).step.name === 'Over')!
    child.vm.$emit(event)
    await nextTick()

    const [first, second] = (await save(wrapper))[2].steps
    const added = event === 'add-after' ? second : first.steps[1]
    expect(added).toMatchObject({ heartRate: { units: 'LTHR' }, primaryTarget: 'heartRate' })
    expect(added).not.toHaveProperty('hr')
  })
})

describe('adding a nested step', () => {
  const single = {
    type: 'Active',
    name: 'Tempo',
    durationSeconds: 600,
    duration: 600,
    distance: 3000,
    cadence: 92,
    power: { value: 0.75, units: '%' }
  }
  const added = { durationSeconds: 60, power: { value: 1, units: '%' } }
  const rows = (wrapper: ReturnType<typeof mountEditor>) =>
    wrapper.findAllComponents(WorkoutStepRow)

  it('keeps the effort of the step as the first of the set, done once', async () => {
    const wrapper = mountEditor({ steps: [single] })
    rows(wrapper)[0]!.vm.$emit('add-nested')
    await nextTick()

    const [set] = await save(wrapper)
    expect(set).toEqual({
      uid: expect.any(String),
      type: 'Active',
      name: 'Tempo',
      reps: 1,
      steps: [expect.objectContaining(single), expect.objectContaining(added)]
    })
    expect(set.steps[0].uid).not.toBe(set.uid)
    expect(set.steps[0]).not.toHaveProperty('reps')
  })

  it('leaves the repeats of a step on the set, at every depth', async () => {
    const wrapper = mountEditor({
      steps: [{ type: 'Active', name: 'Outer', reps: 2, steps: [{ ...single, repeat: 3 }] }]
    })
    rows(wrapper)[1]!.vm.$emit('add-nested')
    await nextTick()

    const [outer] = await save(wrapper)
    expect(outer.reps).toBe(2)
    expect(outer.steps).toHaveLength(1)
    const [set] = outer.steps
    expect(set).toMatchObject({ reps: 3, name: 'Tempo' })
    for (const field of ['durationSeconds', 'distance', 'power', 'cadence', 'repeat']) {
      expect(set).not.toHaveProperty(field)
    }
    expect(set.steps).toEqual([expect.objectContaining(single), expect.objectContaining(added)])
  })

  it('gives the set no target when the metric changes', async () => {
    const wrapper = mountEditor({ steps: [single] })
    rows(wrapper)[0]!.vm.$emit('add-nested')
    await nextTick()
    ;(wrapper.vm as any).applyMetricChange('hr', '')

    const [set] = await save(wrapper)
    expect(set).not.toHaveProperty('heartRate')
    expect(set.steps[0].heartRate).toMatchObject({ value: 0.75, units: 'LTHR' })
  })

  it('removes the set together with its last step', async () => {
    const wrapper = mountEditor({
      steps: [
        { type: 'Active', name: 'Outer', reps: 2, steps: [{ name: 'Set', steps: [single] }] },
        { ...single, name: 'After' }
      ]
    })
    rows(wrapper)[2]!.vm.$emit('remove')
    await nextTick()

    expect((await save(wrapper)).map((saved: any) => saved.name)).toEqual(['After'])
  })
})

describe('WorkoutStepsEditor targets without a threshold', () => {
  const watts = { value: 200, units: 'w' }
  const mountWatts = () =>
    mountEditor({ steps: [step('Steady', { durationSeconds: 600, power: watts })] })

  it('keeps watts when the step is renamed', async () => {
    const wrapper = mountWatts()
    await nameInputs(wrapper)[0]!.setValue('Renamed')

    expect((await save(wrapper))[0]).toMatchObject({ name: 'Renamed', power: watts })
  })

  it('keeps the unit when the target changes', async () => {
    const wrapper = mountWatts()
    const row = wrapper.findComponent(WorkoutStepRow).vm as any
    row.localIntensityStart = 210
    row.handleIntensityStartChange()
    await nextTick()

    expect((await save(wrapper))[0].power).toEqual({ value: 210, units: 'w' })
  })

  it('does not turn watts into a heart rate', async () => {
    const wrapper = mountWatts()
    ;(wrapper.vm as any).applyMetricChange('hr', '')

    const [saved] = await save(wrapper)
    expect(saved.power).toEqual(watts)
    expect(saved).not.toHaveProperty('heartRate')
  })
})

describe('cadence unit of a step', () => {
  it('follows the sport, whatever the targets are set in', () => {
    const wrapper = mountEditor({
      steps: [step('Main', { cadence: 170 })],
      preference: 'hr',
      workoutType: 'Run'
    })

    expect(wrapper.text()).toContain('spm')
    expect(wrapper.text()).not.toContain('rpm')
  })
})

describe('what a step row shows', () => {
  const texts = (wrapper: ReturnType<typeof mountEditor>) => wrapper.text().replace(/\s+/g, ' ')
  const pace = { value: 1, units: 'pace' }

  it('gives a swim its pace per 100 m, its distance and strokes', async () => {
    const wrapper = mountEditor({
      steps: [{ type: 'Active', name: 'Main', distance: 400, pace, primaryTarget: 'pace' }],
      preference: 'pace',
      workoutType: 'Swim',
      sportSettings: { thresholdPace: 100 / 92 }
    })
    expect(texts(wrapper)).toContain('1:32/100 m')
    expect(texts(wrapper)).toContain('spm')
    expect(texts(wrapper)).not.toContain('rpm')

    const distance = wrapper
      .findAll('input')
      .find((i) => i.attributes('aria-label')?.includes('Distance'))!
    await distance.setValue('800')
    const [saved] = await save(wrapper)
    expect(saved).toMatchObject({ distance: 800, prescribedBy: 'distance' })
  })

  it.each([
    [1000, 240, ['3', '30', '300', '3000'], 720],
    [1000, 240, ['1', '15', '150', '1500'], 360],
    [400, 480, ['', '1', '12', '120', '1200'], 1440]
  ])('keeps the speed of a %s m step in %s s while typing %o', async (m, seconds, keys, result) => {
    const wrapper = mountEditor({
      steps: [
        {
          type: 'Active',
          name: 'Main',
          distance: m,
          durationSeconds: seconds,
          heartRate: { value: 0.8, units: 'LTHR' },
          primaryTarget: 'heartRate'
        }
      ],
      preference: 'hr',
      workoutType: 'Swim',
      sportSettings: { lthr: 160 }
    })
    const distance = wrapper
      .findAll('input')
      .find((i) => i.attributes('aria-label')?.includes('Distance'))!
    for (const key of keys) await distance.setValue(key)
    const [saved] = await save(wrapper)
    expect(saved).toMatchObject({ distance: Number(keys.at(-1)), durationSeconds: result })
  })

  it('carries seconds over to the next minute', () => {
    const wrapper = mountEditor({
      steps: [{ type: 'Active', name: 'Run', durationSeconds: 60, pace }],
      workoutType: 'Run',
      sportSettings: { thresholdPace: 1000 / 239.7 }
    })
    expect(texts(wrapper)).toContain('4:00/km')
  })

  it('shows a single value that was saved as a narrow range', () => {
    const range = (start: number, end: number, extra = {}) => ({
      power: { range: { start, end }, units: '%', ...extra }
    })
    const wrapper = mountEditor({
      steps: [
        step('Main', range(0.98, 1.02)),
        step('Easy', { type: 'Warmup', ...range(0.58, 0.62) }),
        step('Build', { type: 'Warmup', ...range(0.58, 0.62, { ramp: true }) })
      ],
      userFtp: 250
    })
    expect(
      (wrapper.vm as any).editedSteps.map((s: any) => [s._intensityStartPct, s._isRamp])
    ).toEqual([
      [100, false],
      [60, false],
      [58, true]
    ])
    expect(texts(wrapper)).toContain('250W')
  })

  it('keeps a warm-up range steady when it says so, and takes it as a ramp when it does not', () => {
    const range = (extra = {}) => ({
      type: 'Warmup',
      power: { range: { start: 0.4, end: 0.6 }, units: '%', ...extra }
    })
    const steps = [step('Steady', range({ ramp: false })), step('Open', range())]
    const ramps = (props = {}) =>
      (mountEditor({ steps, userFtp: 250, ...props }).vm as any).editedSteps.map(
        (s: any) => s._isRamp
      )
    expect(ramps()).toEqual([false, true])
    expect(ramps({ isImport: true })).toEqual([false, false])
  })

  it('shows the power of a step among steps with a pace', () => {
    const wrapper = mountEditor({
      steps: [
        step('Hill', { durationSeconds: 60 }),
        { type: 'Active', name: 'Run', durationSeconds: 60, pace }
      ],
      preference: 'pace',
      workoutType: 'Run',
      sportSettings: { thresholdPace: 4, ftp: 300 }
    })
    expect((wrapper.vm as any).activeMetric).toBe('pace')
    expect((wrapper.vm as any).editedSteps[0]._intensityStartPct).toBe(80)
    expect(texts(wrapper)).toContain('240W')
  })
})

describe('one-leg run cadence (CW-1347)', () => {
  const cadenceInputs = (wrapper: ReturnType<typeof mountEditor>) =>
    wrapper.findAll('input').filter((i) => i.attributes('aria-label')?.includes('cadence'))
  const mountRun = () =>
    mountEditor({
      steps: [step('Stride', { durationSeconds: 60, cadence: 88 })],
      workoutType: 'Run',
      preference: 'power'
    })

  it('shows steps per minute and leaves the stored value alone', async () => {
    const wrapper = mountRun()
    expect((cadenceInputs(wrapper)[0]!.element as HTMLInputElement).value).toBe('176')

    await nameInputs(wrapper)[0]!.setValue('Renamed')
    expect((await save(wrapper))[0]).toMatchObject({ name: 'Renamed', cadence: 88 })
  })

  it('does not change a number while it is typed', async () => {
    const wrapper = mountRun()
    for (const typed of [1, 18, 180]) {
      wrapper
        .findAllComponents(UInput)
        .find((i) => i.attributes('aria-label')?.includes('cadence'))!
        .vm.$emit('update:modelValue', typed)
      await nextTick()
      await nextTick()
      expect((cadenceInputs(wrapper)[0]!.element as HTMLInputElement).value).toBe(String(typed))
    }
    expect((await save(wrapper))[0].cadence).toBe(180)
  })
})

describe('leaving the editor with unsaved changes (CW-1337)', () => {
  const mountActions = () =>
    mount(StructureActions, {
      props: { editing: true, canEdit: true },
      global: {
        stubs: {
          UButton: defineComponent({
            setup:
              (_, { slots }) =>
              () =>
                h('button', slots.default?.())
          }),
          UDropdownMenu: true,
          UModal: defineComponent({
            props: ['open'],
            setup:
              (props, { slots }) =>
              () =>
                props.open ? h('div', { 'data-modal': '' }, slots.footer?.()) : null
          })
        }
      }
    })

  it('asks only when something was changed, and forgets the draft when the editor closes', async () => {
    hasStructureDraft.value = false
    const editor = mountEditor()
    const actions = mountActions()
    await actions.find('button').trigger('click')
    expect(actions.emitted('edit')).toHaveLength(1)

    await nameInputs(editor)[0]!.setValue('Changed')
    expect(hasStructureDraft.value).toBe(true)
    await actions.find('button').trigger('click')
    expect(actions.emitted('edit')).toHaveLength(1)
    await actions.findAll('[data-modal] button')[1]!.trigger('click')
    expect(actions.emitted('edit')).toHaveLength(2)

    editor.unmount()
    expect(hasStructureDraft.value).toBe(false)
  })

  it('asks before Cancel and before leaving the page', async () => {
    hasStructureDraft.value = false
    const editor = mountEditor()
    const actions = mountActions()
    const answer = async (index: number) => {
      await actions.findAll('[data-modal] button')[index]!.trigger('click')
      await flushPromises()
    }
    expect(await confirmStructureDiscard()).toBe(true)

    await nameInputs(editor)[0]!.setValue('Changed')
    void (editor.vm as any).cancelEditing()
    await nextTick()
    await answer(0)
    expect(editor.emitted('cancel')).toBeUndefined()

    const leaving = confirmStructureDiscard()
    await nextTick()
    await answer(0)
    expect(await leaving).toBe(false)

    void (editor.vm as any).cancelEditing()
    await nextTick()
    await answer(1)
    expect(editor.emitted('cancel')).toHaveLength(1)
    expect(actions.find('[data-modal]').exists()).toBe(false)
    editor.unmount()
  })
})

describe('WorkoutStepsEditor length and metric', () => {
  it('drops the distance of a step whose time is typed', async () => {
    const wrapper = mountEditor({
      steps: [step('Kilometre', { durationSeconds: 270, distance: 1000 })]
    })
    const duration = wrapper
      .findAll('input')
      .find((i) => (i.element as HTMLInputElement).value === '4.5')!
    await duration.setValue('5')

    const [saved] = await save(wrapper)
    expect(saved).toMatchObject({ durationSeconds: 300 })
    expect(saved).not.toHaveProperty('distance')

    ;(wrapper.vm as any).durationFactor = 1.5
    ;(wrapper.vm as any).applyScaling()
    expect((await save(wrapper))[0].distance).toBeFalsy()
  })

  it('keeps the distance when the time is only emptied, or something else is edited', async () => {
    const wrapper = mountEditor({
      steps: [step('Kilometre', { durationSeconds: 271, distance: 1000 })]
    })
    const inputs = wrapper.findAll('input')
    await inputs
      .find((i) => (i.element as HTMLInputElement).value === 'Kilometre')!
      .setValue('Fast')
    expect((await save(wrapper))[0]).toMatchObject({ distance: 1000, durationSeconds: 271 })

    await inputs.find((i) => (i.element as HTMLInputElement).value === '4.52')!.setValue('')
    expect((await save(wrapper))[0].distance).toBe(1000)
  })

  it('knows that an old import with a distance is planned by it', async () => {
    const steps = [step('Block', { durationSeconds: 600, distance: 2000 })]
    const [imported] = await save(mountEditor({ steps, workoutType: 'Run', isImport: true }))
    expect(imported).toMatchObject({ distance: 2000, prescribedBy: 'distance' })
    const [own] = await save(mountEditor({ steps, workoutType: 'Run' }))
    expect(own).not.toHaveProperty('prescribedBy')
  })

  it('times a step planned by distance by its pace, as saving does', async () => {
    const thresholdPace = 4
    const pace = { value: 4, units: 'm/s' }
    const rep = {
      type: 'Active',
      name: 'Rep',
      distance: 1200,
      durationSeconds: 300,
      prescribedBy: 'distance',
      pace,
      primaryTarget: 'pace'
    }
    const wrapper = mountEditor({
      steps: [{ type: 'Active', name: 'Set', reps: 3, steps: [rep] }],
      preference: 'pace',
      workoutType: 'Run',
      sportSettings: { thresholdPace }
    })
    const input = wrapper
      .findAll('input')
      .find((i) => (i.element as HTMLInputElement).value === '100')!
    await input.setValue('80')

    const saved = await save(wrapper)
    const stored = computeStructuredWorkoutMetrics(
      { steps: saved },
      {
        refs: { ftp: 0, lthr: 0, maxHr: 0, thresholdPace },
        fallbackOrder: ['pace'],
        workoutType: 'Run'
      }
    )
    expect(saved[0].steps[0]).toMatchObject({ distance: 1200, durationSeconds: 375 })
    expect((wrapper.vm as any).totalDuration).toBe(1125)
    expect(stored.durationSec).toBe(1125)
  })

  it('counts wall rests in the total and does not write them into the steps', async () => {
    const wrapper = mountEditor({
      steps: [step('100', { reps: 4, durationSeconds: 100, restSeconds: 20 })],
      workoutType: 'Swim'
    })
    expect((wrapper.vm as any).totalDuration).toBe(480)
    await nameInputs(wrapper)[0]!.setValue('Hundreds')
    const saved = await save(wrapper)
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({ reps: 4, durationSeconds: 100, restSeconds: 20 })
  })

  it('opens in the metric the steps name, over the preference', () => {
    const wrapper = mountEditor({
      preference: 'hr',
      steps: [
        step('Tempo', {
          durationSeconds: 60,
          heartRate: { value: 0.8, units: 'LTHR' },
          primaryTarget: 'power'
        })
      ]
    })

    expect((wrapper.vm as any).activeMetric).toBe('power')
  })
})
