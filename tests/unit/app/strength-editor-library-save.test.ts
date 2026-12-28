// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { nextTick } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import StrengthExercisesEditor from '../../../app/components/workouts/planned/StrengthExercisesEditor.vue'
import { convertStrengthLoad } from '../../../app/utils/strengthWorkout'
import { hasStructureDraft } from '../../../app/utils/structure-draft'

vi.mock('@tolgee/vue', async () => {
  const en: Record<string, string> = (await import('../../../app/i18n/en/planned-workout.json'))
    .default
  // Templates call t(key); the script calls t.value(key).
  const translate = (key: string) => en[key] ?? key
  return {
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})

const patched: any[] = []
vi.stubGlobal('$fetch', async (url: string, options: any = {}) => {
  if (options.method === 'PATCH') {
    patched.push(options.body)
    return { id: 'item-1', title: options.body.title }
  }
  return []
})

describe('saving a step over its saved exercise', () => {
  it('sends emptied fields so that they are cleared', async () => {
    const editor = await mountSuspended(StrengthExercisesEditor, {
      shallow: true,
      props: { blocks: [], exercises: [] } as any
    })

    await (editor.vm as any).saveStepToLibrary({
      id: 'step-1',
      libraryExerciseId: 'item-1',
      name: 'Squat',
      notes: '',
      videoUrl: '',
      defaultRest: '',
      setRows: [{ id: 'a', index: 1, value: '5' }]
    })

    expect(patched[0]).toMatchObject({ notes: '', videoUrl: '', defaultRest: '' })
  })
})

it('refuses to save an exercise whose name was cleared, and drops an empty one', async () => {
  const mount = async (step: any) => {
    const editor = await mountSuspended(StrengthExercisesEditor, {
      shallow: true,
      props: {
        structuredWorkout: { blocks: [{ type: 'single_exercise', steps: [step] }] }
      } as any
    })
    return editor.vm as any
  }

  const nameless = await mount({ name: '', setRows: [{ value: '5' }] })
  expect(() => nameless.buildStructuredWorkoutPayload()).toThrow('has no name')

  const empty = await mount({ name: '', setRows: [{}] })
  expect(empty.buildStructuredWorkoutPayload().blocks).toEqual([])
})

it('keeps the seconds of a planned duration when it is saved again', async () => {
  const editor = await mountSuspended(StrengthExercisesEditor, {
    shallow: true,
    props: { blocks: [], exercises: [], initialDurationSec: 1830 } as any
  })

  expect((editor.vm as any).buildStructuredWorkoutPayload().durationSec).toBe(1830)
})

it('notices unsaved edits until the editor closes (CW-1337)', async () => {
  const editor = await mountSuspended(StrengthExercisesEditor, {
    shallow: true,
    props: {
      exercises: [{ name: 'Squat', sets: 3, reps: '5' }],
      initialDurationSec: 1800
    } as any
  })
  await nextTick()
  expect(hasStructureDraft.value).toBe(false)

  ;(editor as any).setupState.manualDurationMinutes.value = 45
  await nextTick()
  expect(hasStructureDraft.value).toBe(true)

  editor.unmount()
  expect(hasStructureDraft.value).toBe(false)
})

describe('editing a strength exercise', () => {
  const mountWith = async (step: any, props: any = {}) => {
    const editor = await mountSuspended(StrengthExercisesEditor, {
      shallow: true,
      props: {
        structuredWorkout: { blocks: [{ id: 'b', type: 'single_exercise', steps: [step] }] },
        ...props
      } as any
    })
    const state = (editor as any).setupState
    return { editor, vm: editor.vm as any, step: () => state.localBlocks.value[0].steps[0] }
  }
  const squat = {
    id: 's',
    name: 'Squat',
    libraryExerciseId: 'squat',
    notes: 'Knees out',
    videoUrl: 'https://youtu.be/dQw4w9WgXcQ',
    prescriptionMode: 'reps',
    loadMode: 'weight_lb',
    setRows: [{ value: '5', loadValue: '100' }]
  }

  it('converts the weight when its unit changes', async () => {
    const { vm, step } = await mountWith(squat)
    vm.updateStepParameter(step(), 1, 'load:weight_kg')
    expect(step().setRows[0].loadValue).toBe('45.36')
    vm.updateStepParameter(step(), 1, 'load:weight_lb')
    expect(step().setRows[0].loadValue).toBe('100')
    vm.updateStepParameter(step(), 1, 'load:weight_per_side_lb')
    expect(step().setRows[0]).toMatchObject({ value: '5', loadValue: '' })
  })

  it('adds the rest column next to a load, and then nothing more', async () => {
    const { vm, step } = await mountWith(squat)
    vm.addStepParameter(step())
    expect(step()).toMatchObject({ loadMode: 'weight_lb', showRestColumn: true })
    expect(vm.canAddParameter(step())).toBe(false)
  })

  it('takes notes and video from the exercise that replaces another', async () => {
    const { vm, step } = await mountWith(squat)
    vm.openLibraryPicker(0, 0)
    vm.applyExerciseToTarget({ id: 'bench', title: 'Bench press', notes: 'Feet flat' })
    expect(step()).toMatchObject({ id: 's', name: 'Bench press', notes: 'Feet flat' })
    expect(step().videoUrl).toBeFalsy()
  })

  it('says whether the load was edited, and follows a change made elsewhere', async () => {
    const { editor, vm } = await mountWith(squat, { initialTss: 40 })
    expect(vm.buildStructuredWorkoutPayload()).toMatchObject({ tss: 40, tssEdited: false })

    await editor.setProps({ initialTss: 65 } as any)
    expect(vm.buildStructuredWorkoutPayload()).toMatchObject({ tss: 65, tssEdited: false })
    expect(hasStructureDraft.value).toBe(false)

    ;(editor as any).setupState.manualTssInput.value = '0'
    expect(vm.buildStructuredWorkoutPayload()).toMatchObject({ tss: 0, tssEdited: true })
  })
})

it.each([
  ['60,5', 'weight_kg', 'weight_lb', '133,38'],
  ['100-110', 'weight_lb', 'weight_kg', '45.36-49.9'],
  ['40 lb', 'weight_lb', 'weight_kg', '40 lb'],
  ['100', 'weight_per_side_lb', 'generic', '100 lb/side'],
  ['60', 'generic', 'weight_kg', '60']
] as const)('turns a load of %s from %s to %s into %s', (load, from, to, expected) => {
  expect(convertStrengthLoad(load, from, to)).toBe(expected)
})

it('locks the custom exercise fields while saving', async () => {
  const wrapper = await mountSuspended(StrengthExercisesEditor, {
    shallow: true,
    props: { blocks: [], exercises: [] } as any,
    global: {
      stubs: {
        UiSaveModal: false,
        UModal: { template: '<div><slot name="body"/></div>' },
        UInput: { template: '<input />' }
      }
    }
  })
  const vm = wrapper.vm as any
  vm.openCustomExerciseModal()
  vm.customExerciseForm.title = 'Squat'
  const sending = vm.createCustomExercise()
  await nextTick()
  const input = wrapper.get('input[aria-label="Exercise title"]')
  expect(input.element.closest('[inert]')).toBeTruthy()
  await sending
  wrapper.unmount()
})

it.each(['custom', 'step'])('reuses the id after a lost %s exercise response', async (kind) => {
  const wrapper = await mountSuspended(StrengthExercisesEditor, {
    shallow: true,
    props: { blocks: [], exercises: [] } as any
  })
  const vm = wrapper.vm as any
  const send = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ id: 'squat', title: 'Squat' })
  const previousFetch = globalThis.$fetch
  vi.stubGlobal('$fetch', send)
  try {
    vm.customExerciseForm.title = 'Squat'
    const step = { id: 's', name: 'Squat', setRows: [{ id: 'one', index: 1, value: '5' }] }
    const save = () => (kind === 'custom' ? vm.createCustomExercise() : vm.saveStepToLibrary(step))
    await save()
    await save()
    expect(send).toHaveBeenCalledTimes(2)
    const [first, retry] = send.mock.calls.map(([, request]) => request.body.creationId)
    expect(first).toBeTruthy()
    expect(retry).toBe(first)
  } finally {
    vi.stubGlobal('$fetch', previousFetch)
    wrapper.unmount()
  }
})
