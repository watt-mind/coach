import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref, type Ref } from 'vue'
import { useWorkoutComparisonStore } from '../../../../app/stores/workout-comparison'

const mocks = vi.hoisted(() => ({
  storage: {} as Record<string, unknown>,
  nuxtApp: null as null | { isHydrating: boolean; hooks: { hookOnce: ReturnType<typeof vi.fn> } }
}))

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

  it('follows another tab', async () => {
    const store = useWorkoutComparisonStore()
    ids().value = ['b']
    await nextTick()
    expect(store.selectedWorkoutIds).toEqual(['b'])
  })
})
