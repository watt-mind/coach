// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { it, expect, vi } from 'vitest'
import Editor from '../../../../../app/components/workouts/WorkoutTemplateEditor.vue'
vi.mock('@tolgee/vue', () => ({ useTranslate: () => ({ t: ref((key: string) => key) }) }))
mockNuxtImport('useWorkoutTemplateFolders', () => () => ({
  flat: ref([]),
  ensureFoldersLoaded: vi.fn()
}))
const mountEditor = (template = {}) =>
  mountSuspended(Editor, {
    shallow: true,
    props: {
      template: {
        id: '1',
        title: 'Gym',
        type: 'Gym',
        folderId: null,
        updatedAt: new Date(0).toISOString(),
        structuredWorkout: { blocks: [{}], steps: [] },
        ...template
      }
    },
    global: { stubs: { UButton: { template: '<button><slot/></button>' } } }
  })
it('does not offer interval steps on a gym template', async () => {
  expect((await mountEditor()).text()).not.toContain('template_add_step')
})
it.each(['WeightTraining', 'Strength Training'])(
  'does not offer them on an empty %s template either',
  async (type) => {
    const editor = await mountEditor({ type, structuredWorkout: null })
    expect(editor.text()).not.toContain('template_add_step')
  }
)
it('sends only the changed title with the original version', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('$fetch', fetch)
  try {
    const vm = (await mountEditor()).vm as any
    vm.localTemplate.title = 'New'
    await vm.saveTemplate()
    expect(fetch.mock.calls.at(-1)?.[1].body).toEqual({
      title: 'New',
      expectedUpdatedAt: new Date(0).toISOString(),
      ownerScope: 'athlete'
    })
  } finally {
    vi.unstubAllGlobals()
  }
})
it('drops the exercises for another sport only once that is confirmed', async () => {
  const blocks = [{ steps: [{ name: 'Squat' }] }]
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
  vi.stubGlobal('confirm', confirm)
  try {
    const vm = (await mountEditor({ structuredWorkout: { blocks } })).vm as any
    vm.changeType('Ride')
    expect(vm.localTemplate.type).toBe('Gym')
    expect(vm.localTemplate.structuredWorkout.blocks).toHaveLength(1)

    vm.changeType('Ride')
    expect(vm.localTemplate.type).toBe('Ride')
    expect(vm.localTemplate.structuredWorkout).toEqual({ steps: [] })
  } finally {
    vi.unstubAllGlobals()
  }
})
it('keeps the steps of an older strength template for a sport with intervals', async () => {
  const steps = [{ type: 'Active', name: 'Circuit', durationSeconds: 600 }]
  const vm = (await mountEditor({ structuredWorkout: { steps } })).vm as any
  vm.changeType('Ride')
  expect(vm.localTemplate.structuredWorkout.steps).toMatchObject(steps)
})
