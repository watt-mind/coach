// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { computed } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import WorkoutsEditModal from '../../../../app/components/workouts/WorkoutsEditModal.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))

const { units } = vi.hoisted(() => ({ units: { value: 'Kilometers' } }))
mockNuxtImport('useDistanceUnits', () => () => ({
  units: computed(() => units.value),
  distanceUnit: computed(() => 'km'),
  elevationUnit: computed(() => 'm')
}))

const save = async (
  workout: Record<string, unknown>,
  edit: (state: Record<string, unknown>) => void
) => {
  const fetchMock: any = vi.fn(async () => [])
  fetchMock.raw = vi.fn().mockResolvedValue({ _data: null })
  vi.stubGlobal('$fetch', fetchMock)
  const wrapper = await mountSuspended(WorkoutsEditModal, {
    shallow: true,
    props: { open: true, workout }
  })
  const vm = wrapper.vm as any
  edit(vm.state)
  await vm.onSubmit()
  return fetchMock.mock.calls.find((call: any[]) => call[1]?.method === 'PATCH')[1].body
}

const workout = {
  id: 'w1',
  title: 'Ride',
  type: 'Ride',
  date: '2026-11-01T06:30:45.000Z',
  durationSec: 3600,
  tss: null,
  trainingLoad: 50,
  distanceMeters: 5004,
  calories: 300,
  elevationGain: 81.4,
  tags: ['Long', 'icu:race'],
  customMetrics: { stomachFeel: 3 }
}

describe('WorkoutsEditModal', () => {
  it('opens with the effective heart rate load and sends an entered zero', async () => {
    const body = await save(
      {
        ...workout,
        source: 'garmin',
        tss: 0,
        trainingLoad: null,
        hrLoad: 48,
        manuallyEditedFields: []
      },
      (state) => {
        expect(state.trainingLoad).toBe(48)
        state.trainingLoad = 0
      }
    )
    expect(body).toEqual({ tss: 0, trainingLoad: 0 })
  })

  it('leaves the start time and the load alone on a rename', async () => {
    const body = await save(workout, (state) => (state.title = 'Renamed'))

    expect(body).toEqual({ title: 'Renamed' })
  })

  it('sends the changed values, also emptied ones', async () => {
    const body = await save(workout, (state) => {
      state.distanceKm = 6
      state.calories = ''
    })

    expect(body).toEqual({ distanceMeters: 6000, calories: null })
  })

  it('sends an entered load of 0 and a changed start time', async () => {
    const body = await save(workout, (state) => {
      state.trainingLoad = 0
      state.startTime = '09:15'
    })

    expect(body).toMatchObject({ tss: 0, trainingLoad: 0 })
    expect(body.date).toBeDefined()
  })

  it.each([
    ['a short swim after a time correction', { type: 'Swim', distanceMeters: 25 }, 9, undefined],
    ['a distance just under the limit', { durationSec: 432000 }, 432000, 3106.5]
  ])('accepts %s with miles', async (_, values, seconds, miles) => {
    units.value = 'Miles'
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue([]))
    const wrapper = await mountSuspended(WorkoutsEditModal, {
      shallow: true,
      props: { open: true, workout: { ...workout, ...values } }
    })
    const vm = wrapper.vm as any
    vm.durationHours = Math.floor(seconds / 3600)
    vm.durationMinutes = 0
    vm.durationSeconds = seconds % 3600
    if (miles) vm.state.distanceKm = miles

    expect(vm.validateValues()).toEqual([])
    units.value = 'Kilometers'
  })
})
