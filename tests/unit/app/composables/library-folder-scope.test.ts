// @vitest-environment nuxt
import { flushPromises } from '@vue/test-utils'
import { effectScope, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useTrainingPlanFolders } from '../../../../app/composables/useTrainingPlanFolders'
import { useWorkoutTemplateFolders } from '../../../../app/composables/useWorkoutTemplateFolders'

vi.mock('@tolgee/vue', async () => {
  const { ref } = await import('vue')
  return { useTranslate: () => ({ t: ref((key: string) => key) }) }
})

const scopes: ReturnType<typeof effectScope>[] = []

afterEach(() => {
  scopes.splice(0).forEach((scope) => scope.stop())
  vi.unstubAllGlobals()
  localStorage.clear()
  clearNuxtState()
})

describe.each([
  ['training-plan-folders', useTrainingPlanFolders],
  ['workout-template-folders', useWorkoutTemplateFolders]
])('%s', (prefix, useFolders) => {
  const folder = { id: 'f1', parentId: null, name: 'Base', children: [] }

  async function open(stored: string) {
    localStorage.setItem(`${prefix}:scope:test`, stored)
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue({ tree: [folder], flat: [folder] }))
    const source = ref<'athlete' | 'coach'>('athlete')
    const scope = effectScope()
    scopes.push(scope)
    const folders = scope.run(() => useFolders('test', { librarySource: source }))!
    await flushPromises()
    return { folders, source }
  }

  it('keeps the stored folder, and drops it when the source changes', async () => {
    const { folders, source } = await open('f1')
    expect(folders.selectedScope.value).toBe('f1')

    source.value = 'coach'
    await flushPromises()
    expect(folders.selectedScope.value).toBe('all')
  })

  it('keeps the coach list when an older athlete request finishes last', async () => {
    const { folders, source } = await open('all')
    const old = Promise.withResolvers<unknown>()
    const coach = { ...folder, id: 'coach', name: 'Coach plans' }
    vi.stubGlobal(
      '$fetch',
      vi
        .fn()
        .mockReturnValueOnce(old.promise)
        .mockResolvedValueOnce({ tree: [coach], flat: [coach] })
    )
    const reload = folders.refreshFolders()
    source.value = 'coach'
    await flushPromises()
    folders.setSelectedScope(coach.id)
    old.resolve({ tree: [folder], flat: [folder] })
    await reload
    await flushPromises()
    expect(folders.flat.value).toEqual([coach])
    expect(folders.selectedScope.value).toBe(coach.id)
  })

  it('keeps a second folder picker independent when it shows a different source', async () => {
    const { folders } = await open('f1')
    const coach = { ...folder, id: 'coach' }
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue({ tree: [coach], flat: [coach] }))
    const scope = effectScope()
    scopes.push(scope)
    const picker = scope.run(() => useFolders('picker', { librarySource: ref('coach' as const) }))!
    await flushPromises()
    expect(picker.flat.value).toEqual([coach])
    expect(folders.flat.value).toEqual([folder])
    expect(folders.selectedScope.value).toBe(folder.id)
  })

  it('drops a stored folder that the loaded list does not hold', async () => {
    const { folders } = await open('deleted')
    expect(folders.selectedScope.value).toBe('all')
  })
})
