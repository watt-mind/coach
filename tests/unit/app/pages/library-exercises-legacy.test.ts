// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { describe, expect, it, vi } from 'vitest'
import ExercisesPage from '../../../../app/pages/library/exercises/index.vue'

vi.mock('@tolgee/vue', async () => {
  const { ref } = await import('vue')
  return {
    useTranslate: () => {
      const t = ref((key: string) => key) as any
      return { t }
    },
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})

describe('strength exercise library', () => {
  it('counts a filter as a search when nothing matches', async () => {
    const page = await mountSuspended(ExercisesPage, {
      shallow: true,
      global: { mocks: { $t: (key: string) => key } }
    })
    const vm = page.vm as any
    expect(vm.isFiltered).toBe(false)
    vm.selectedPattern = 'hinge'
    expect(vm.isFiltered).toBe(true)
  })

  it('edits an exercise from before set rows with its prescription', async () => {
    const page = await mountSuspended(ExercisesPage, {
      shallow: true,
      global: { mocks: { $t: (key: string) => key } }
    })
    const legacy = { id: 'a', title: 'Row', sets: 3, reps: '8', weight: '40 kg', setRows: null }

    const form = (page.vm as any).mapExerciseToForm(legacy)

    expect(form).toMatchObject({ prescriptionMode: 'reps', loadMode: 'weight_kg' })
    expect(form.setRows).toHaveLength(3)
    expect(form.setRows[0]).toMatchObject({ value: '8', loadValue: '40 kg' })
  })
})

it('retries a new exercise with the same id after a lost response', async () => {
  const page = await mountSuspended(ExercisesPage, { shallow: true })
  const vm = page.vm as any
  const send = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({})
  vi.stubGlobal('$fetch', send)
  try {
    vm.openCreateModal()
    vm.form.title = 'Squat'
    await vm.saveExercise()
    expect(vm.isEditorOpen).toBe(true)
    await vm.saveExercise()
    expect(vm.isEditorOpen).toBe(false)
    const ids = send.mock.calls
      .filter(([, options]) => options?.method === 'POST')
      .map(([, options]) => options.body.creationId)
    expect(ids).toEqual([expect.any(String), ids[0]])
  } finally {
    vi.unstubAllGlobals()
    page.unmount()
  }
})
