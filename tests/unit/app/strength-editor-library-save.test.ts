// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { describe, expect, it, vi } from 'vitest'
import StrengthExercisesEditor from '../../../app/components/workouts/planned/StrengthExercisesEditor.vue'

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
