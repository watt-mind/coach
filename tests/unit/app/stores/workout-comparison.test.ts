import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref, type Ref } from 'vue'
import { useWorkoutComparisonStore } from '../../../../app/stores/workout-comparison'
import { MAX_COMPARED_WORKOUTS } from '../../../../shared/workout-comparison'

const mocks = vi.hoisted(() => ({
  storage: {} as Record<string, unknown>,
  toast: vi.fn(),
  nuxtApp: null as null | { isHydrating: boolean; hooks: { hookOnce: ReturnType<typeof vi.fn> } }
}))

vi.mock('../../../../app/composables/useAppTranslate', () => ({
  useAppTranslate: () => ({ t: (key: string) => key })
}))
vi.mock('@nuxt/ui/composables/useToast', () => ({ useToast: () => ({ add: mocks.toast }) }))
vi.mock('@vueuse/core', () => ({ useStorage: (key: string) => mocks.storage[key] }))
vi.mock('#app/nuxt', async (original) => ({
  ...(await original<object>()),
  tryUseNuxtApp: () => mocks.nuxtApp
}))

const ids = () => mocks.storage['workout-comparison:selected-ids'] as Ref<string[]>

describe('workout comparison basket', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mocks.nuxtApp = null
    mocks.toast.mockClear()
    mocks.storage = {
      'workout-comparison:selected-ids': ref(['a', 'b']),
      'workout-comparison:snapshots': ref({
        a: { id: 'a', title: 'A' },
        b: { id: 'b', title: 'B' }
      })
    }
  })

  it('restores the stored basket and saves changes', async () => {
    const store = useWorkoutComparisonStore()
    expect(store.selectedWorkouts.map((workout) => workout.title)).toEqual(['A', 'B'])

    store.addWorkout({ id: 'c', title: 'C' })
    await nextTick()
    expect(ids().value).toEqual(['a', 'b', 'c'])
  })

  it('keeps the stored basket through hydration of an empty server state', async () => {
    const hookOnce = vi.fn()
    mocks.nuxtApp = { isHydrating: true, hooks: { hookOnce } }
    const pinia = createPinia()
    pinia.state.value['workout-comparison'] = { selectedWorkoutIds: [], snapshots: {} }
    setActivePinia(pinia)

    const store = useWorkoutComparisonStore()
    await nextTick()
    expect(store.count).toBe(0)
    expect(ids().value).toEqual(['a', 'b'])

    hookOnce.mock.calls[0]?.[1]()
    await nextTick()
    expect(store.selectedWorkoutIds).toEqual(['a', 'b'])
    expect(ids().value).toEqual(['a', 'b'])
  })

  it('prefers a selection made before the restore, such as one from the address', async () => {
    const hookOnce = vi.fn()
    mocks.nuxtApp = { isHydrating: true, hooks: { hookOnce } }
    const store = useWorkoutComparisonStore()
    store.setWorkoutIds(['x', 'y'])

    hookOnce.mock.calls[0]?.[1]()
    await nextTick()
    expect(store.selectedWorkoutIds).toEqual(['x', 'y'])
    expect(ids().value).toEqual(['x', 'y'])
  })

  it('takes no more workouts than one comparison can hold and says so', () => {
    const store = useWorkoutComparisonStore()
    const many = Array.from({ length: MAX_COMPARED_WORKOUTS + 1 }, (_, i) => `w${i}`)
    store.setWorkoutIds(many)
    expect(store.count).toBe(MAX_COMPARED_WORKOUTS)
    expect(mocks.toast).toHaveBeenCalledTimes(1)

    expect(store.toggleWorkout({ id: 'one-more', title: 'One more' })).toBe(false)
    expect(store.count).toBe(MAX_COMPARED_WORKOUTS)
    expect(mocks.toast).toHaveBeenCalledTimes(2)

    expect(store.toggleWorkout({ id: 'w0', title: 'W0' })).toBe(true)
    expect(store.toggleWorkout({ id: 'one-more', title: 'One more' })).toBe(true)
    expect(store.isSelected('one-more')).toBe(true)
  })

  it('follows another tab', async () => {
    const store = useWorkoutComparisonStore()
    ids().value = ['b']
    await nextTick()
    expect(store.selectedWorkoutIds).toEqual(['b'])
  })
})
