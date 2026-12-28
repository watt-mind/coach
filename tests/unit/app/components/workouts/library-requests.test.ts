// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { expect, it, vi, afterEach } from 'vitest'
import Preview from '../../../../../app/components/workouts/WorkoutTemplatePreviewModal.vue'
import Strength from '../../../../../app/components/workouts/planned/StrengthExercisesEditor.vue'
afterEach(() => {
  vi.unstubAllGlobals()
})
function delayedFirst(result: unknown) {
  let finish!: (data: unknown) => void
  const first = new Promise((resolve) => {
    finish = resolve
  })
  vi.stubGlobal('$fetch', vi.fn().mockReturnValueOnce(first).mockResolvedValue(result))
  return finish
}
it('keeps the most recently opened preview', async () => {
  const vm = (await mountSuspended(Preview, { shallow: true, props: { templateId: null } }))
    .vm as any
  const finish = delayedFirst({ template: { id: 'b' } })
  const previous = vm.fetchTemplate('a')
  await vm.fetchTemplate('b')
  finish({ template: { id: 'a' } })
  await previous
  expect(vm.template.id).toBe('b')
})
it('keeps the latest exercise search', async () => {
  const vm = (await mountSuspended(Strength, { shallow: true, props: { exercises: [] } })).vm as any
  const finish = delayedFirst(['Squat'])
  vm.libraryQuery = 's'
  const previous = vm.fetchLibraryExercises()
  vm.libraryQuery = 'squat'
  await vm.fetchLibraryExercises()
  finish(['Shoulder', 'Squat'])
  await previous
  expect(vm.libraryItems).toEqual(['Squat'])
})

it('asks for the whole exercise library', async () => {
  const vm = (await mountSuspended(Strength, { shallow: true, props: { exercises: [] } })).vm as any
  const request = vi.fn().mockResolvedValue([])
  vi.stubGlobal('$fetch', request)

  await vm.fetchLibraryExercises()

  expect(request.mock.lastCall![1].query.all).toBe(true)
})

vi.mock('@tolgee/vue', async () => {
  const { ref } = await import('vue')
  return {
    useTranslate: () => ({ t: ref((key: string) => key) }),
    useTolgee: () => ref({ getLanguage: () => 'en' })
  }
})
