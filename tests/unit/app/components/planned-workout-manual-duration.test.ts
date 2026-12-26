// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { computed } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import PlannedWorkoutModal from '../../../../app/components/PlannedWorkoutModal.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => computed(() => ({ getLanguage: () => 'en' }))
}))
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))
mockNuxtImport('useAuth', () => () => ({
  data: computed(() => ({ user: { timezone: 'Pacific/Auckland' } })),
  status: computed(() => 'authenticated')
}))

afterEach(() => vi.unstubAllGlobals())

it('keeps the decimals of manually entered minutes', async () => {
  const fetch = vi.fn().mockResolvedValue({})
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(PlannedWorkoutModal, {
    shallow: true,
    props: {
      modelValue: false,
      plannedWorkout: { id: 'p1', title: 'Run', type: 'Run', date: '2026-12-25' }
    }
  })
  const vm = wrapper.vm as any
  vm.manualWorkout.title = 'Run'
  vm.manualWorkout.durationMinutes = 30.5
  await vm.createManualWorkout()

  const post = fetch.mock.calls.find((call: any[]) => call[0] === '/api/workouts/manual')
  expect(post?.[1].body.durationSec).toBe(1830)
})

it('records a manual entry at the planned start time of the athlete', async () => {
  const fetch = vi.fn().mockResolvedValue({})
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(PlannedWorkoutModal, {
    shallow: true,
    props: {
      modelValue: false,
      plannedWorkout: {
        id: 'p1',
        title: 'Race',
        type: 'Run',
        date: '2026-12-25T00:00:00.000Z',
        startTime: '07:00'
      }
    }
  })
  const vm = wrapper.vm as any
  vm.manualWorkout.title = 'Race'
  vm.manualWorkout.durationMinutes = 180
  await vm.createManualWorkout()

  const post = fetch.mock.calls.find((call: any[]) => call[0] === '/api/workouts/manual')
  expect(post?.[1].body.date).toBe('2026-12-24T18:00:00.000Z')
})
