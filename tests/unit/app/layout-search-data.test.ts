// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { computed, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import DefaultLayout from '../../../app/layouts/default.vue'

const { loaded, fakeFetch } = vi.hoisted(() => {
  const loaded: string[] = []
  const fakeFetch = (url: string, options: { immediate?: boolean } = {}) => {
    const execute = async () => {
      loaded.push(url)
    }
    if (options.immediate !== false) void execute()
    return {
      data: {
        value: url.endsWith('/upcoming')
          ? { workouts: [{ id: 'one', title: 'Ride', date: '2026-04-10T00:00:00Z' }] }
          : null
      },
      execute,
      refresh: execute
    }
  }
  return { loaded, fakeFetch }
})

vi.mock('@tolgee/vue', () => {
  const t = Object.assign((key: string) => key, { value: (key: string) => key })
  return {
    useTranslate: () => ({ t }),
    useTolgee: () => ref({ getLanguage: () => 'en' })
  }
})

vi.mock('../../../app/components/navigation/useCoachingRole', () => ({
  useCoachingRole: () => ({
    isCoachForAnyone: computed(() => false),
    isPureAthlete: computed(() => false),
    showFullCoachingSuite: computed(() => true)
  })
}))

mockNuxtImport('useFormat', () => () => ({
  getUserLocalDate: () => new Date(),
  formatDateUTC: () => 'Friday',
  formatDate: () => 'Thursday'
}))
mockNuxtImport('useAuth', () => () => ({
  data: ref(null),
  refresh: vi.fn(),
  signOut: vi.fn()
}))
mockNuxtImport('useRoute', () => () => ({ path: '/dashboard', query: {}, params: {}, matched: [] }))
mockNuxtImport('useUserRuns', () => () => ({ refresh: vi.fn() }))
mockNuxtImport('useUserRunsState', () => () => ({
  runs: ref([]),
  onTaskCompleted: vi.fn(),
  onTaskFailed: vi.fn()
}))

mockNuxtImport('useFetch', () => fakeFetch as any)
mockNuxtImport('useLazyFetch', () => fakeFetch as any)

describe('search data in the default layout', () => {
  beforeEach(() => {
    loaded.length = 0
    setActivePinia(createPinia())
  })

  it('loads the workouts when the search opens, not with the page', async () => {
    const wrapper = await mountSuspended(DefaultLayout, {
      shallow: true,
      global: {
        stubs: {
          UDashboardGroup: { template: '<div><slot /></div>' },
          UDashboardSearch: { name: 'SearchStub', template: '<div />', emits: ['update:open'] }
        }
      }
    })
    expect(loaded).toEqual([])

    const upcoming = (wrapper.vm as any).groups.find(
      (group: any) => group.id === 'upcoming-workouts'
    )
    expect(upcoming.items[0].description).toBe('Friday')
    const search = wrapper.findComponent({ name: 'SearchStub' })
    search.vm.$emit('update:open', false)
    expect(loaded).toEqual([])

    search.vm.$emit('update:open', true)
    expect(loaded).toEqual(['/api/workouts', '/api/workouts/planned/upcoming'])
  })
})
