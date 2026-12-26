// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { nextTick } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import StrengthExercisesEditor from '../../../app/components/workouts/planned/StrengthExercisesEditor.vue'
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
