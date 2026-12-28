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

const athlete = vi.hoisted(() => ({ timezone: { value: 'Pacific/Auckland' } }))
mockNuxtImport('useAthleteDay', () => () => athlete)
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

it('sends an entry again with the same id, and another entry with a new one', async () => {
  const fetch = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({})
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(PlannedWorkoutModal, {
    shallow: true,
    props: {
      modelValue: true,
      plannedWorkout: { id: 'p1', title: 'Run', type: 'Run', date: '2026-12-25' }
    }
  })
  const vm = wrapper.vm as any
  const save = async () => {
    vm.manualWorkout.title = 'Run'
    vm.manualWorkout.durationMinutes = 30
    await vm.createManualWorkout()
  }
  await save()
  await save()
  await wrapper.setProps({ modelValue: false })
  await save()

  const ids = fetch.mock.calls
    .filter((call: any[]) => call[0] === '/api/workouts/manual')
    .map((call: any[]) => call[1].body.entryId)
  expect(ids).toHaveLength(3)
  expect(ids[0]).toBe(ids[1])
  expect(ids[2]).not.toBe(ids[0])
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

it('uses the athlete clock when the coach lives in Auckland', async () => {
  athlete.timezone.value = 'Asia/Kathmandu'
  const fetch = vi.fn().mockResolvedValue({})
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(PlannedWorkoutModal, {
    shallow: true,
    props: {
      modelValue: false,
      plannedWorkout: { id: 'p', title: 'Run', type: 'Run', date: '2026-01-01', startTime: '07:00' }
    }
  })
  const vm = wrapper.vm as any
  vm.manualWorkout.title = 'Run'
  vm.manualWorkout.durationMinutes = 30
  await vm.createManualWorkout()
  expect(fetch.mock.calls.find(([url]) => url === '/api/workouts/manual')?.[1].body.date).toBe(
    '2026-01-01T01:15:00.000Z'
  )
})

it('submits localized numbers from the manual workout fields', async () => {
  const { useManualWorkout } = await import('../../../../app/composables/useManualWorkout')
  const { default: Fields } =
    await import('../../../../app/components/workouts/ManualWorkoutFields.vue')
  const { draft, values, errors, isValid } = useManualWorkout(() => 'Ride')
  draft.value.title = 'Ride'
  const wrapper = await mountSuspended(Fields, {
    props: { modelValue: draft.value, errors: errors.value }
  })
  const inputs = wrapper.findAll('input')
  await inputs[1]!.setValue('1.234,5')
  await inputs[2]!.setValue('345,5')
  await inputs[3]!.setValue('412,5')
  expect(values.value).toMatchObject({ durationSec: 74070, distanceMeters: 345500, tss: 412.5 })
  expect(isValid.value).toBe(true)
  await inputs[2]!.setValue('1,2,3')
  expect(isValid.value).toBe(false)
  await inputs[2]!.setValue('')
  expect(values.value.distanceMeters).toBeNull()
  wrapper.unmount()
})

it('reads grouped English minutes and training load', async () => {
  const { useManualWorkout } = await import('../../../../app/composables/useManualWorkout')
  const { draft, values } = useManualWorkout(() => 'Ride')
  draft.value.durationMinutes = '1,500'
  draft.value.tss = '1,500'
  expect(values.value).toMatchObject({ durationSec: 90000, tss: 1500 })
})
