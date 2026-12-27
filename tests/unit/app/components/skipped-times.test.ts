// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import PlannedWorkoutModal from '../../../../app/components/PlannedWorkoutModal.vue'
import FoodItemModal from '../../../../app/components/nutrition/FoodItemModal.vue'
import WindowBlock from '../../../../app/components/nutrition/WindowBlock.vue'
import Slideover from '../../../../app/components/recovery/RecoveryContextSlideover.vue'

const athlete = vi.hoisted(() => ({ timezone: 'Europe/Budapest' }))
mockNuxtImport('useAuth', () => () => ({
  data: ref({ user: { timezone: athlete.timezone } }),
  status: ref('authenticated')
}))
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: Object.assign((key: string) => key, { value: (key: string) => key }) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

const toast = vi.hoisted(() => ({ add: vi.fn() }))
mockNuxtImport('useToast', () => () => toast)

const request = vi.fn()
beforeEach(() => vi.stubGlobal('$fetch', request.mockReset().mockResolvedValue({})))
afterEach(() => {
  athlete.timezone = 'Europe/Budapest'
  toast.add.mockClear()
  vi.unstubAllGlobals()
})

it('keeps the recovery form open for a skipped time and saves a correction', async () => {
  const wrapper = await mountSuspended(Slideover, {
    shallow: true,
    props: { open: false, item: null, createMode: true }
  })
  await wrapper.setProps({ open: true })
  const vm = wrapper.vm as any
  vm.journeyForm.timestamp = '2027-03-28T02:30'
  await vm.handleSave()
  expect(request).not.toHaveBeenCalled()
  expect(toast.add).toHaveBeenCalledWith(
    expect.objectContaining({ title: 'invalid_local_time', color: 'error' })
  )
  vm.journeyForm.timestamp = '2027-03-28T03:30'
  await vm.handleSave()
  expect(request.mock.lastCall![1].body.timestamp).toBe('2027-03-28T01:30:00.000Z')
})

it('rejects a skipped food time but allows a repeated time', async () => {
  const wrapper = await mountSuspended(FoodItemModal, {
    shallow: true,
    props: { open: false, date: '2027-03-28', mode: 'add' }
  })
  await wrapper.setProps({ open: true })
  const vm = wrapper.vm as any
  vm.state.logged_at = '02:30'
  await vm.onSubmit()
  expect(request).not.toHaveBeenCalled()
  await wrapper.setProps({ open: false, date: '2027-10-31' })
  await wrapper.setProps({ open: true })
  vm.state.logged_at = '02:30'
  await vm.onSubmit()
  expect(request.mock.lastCall![1].body.item.logged_at).toMatch(/^2027-10-31T0[01]:30:00.000Z$/)
})

it('does not show an invented hour for food in a fueling window', async () => {
  const wrapper = await mountSuspended(WindowBlock, {
    shallow: true,
    props: {
      type: 'DAILY_BASE',
      title: 'Breakfast',
      startTime: '2027-03-28T00:00:00Z',
      endTime: '2027-03-28T03:00:00Z',
      targetCarbs: 50,
      targetProtein: 0,
      targetFat: 0,
      items: []
    }
  })
  const vm = wrapper.vm as any
  expect(vm.getItemTime({ date: '2027-03-28', logged_at: '02:30' })).toBeNull()
  expect(vm.getItemTime({ logged_at: '02:30' })).toBeNull()
  expect(vm.getItemTime({ logged_at: '2027-03-28T02:30:00' })).toBeNull()
  expect(vm.getItemTime({ logged_at: '2027-03-28T02:30:00Z' })).toBe('04:30')
})

it('leaves food time conversion to the server for an unknown zone', async () => {
  athlete.timezone = 'Europe/Berln'
  const wrapper = await mountSuspended(FoodItemModal, {
    shallow: true,
    props: { open: false, date: '2027-03-28', mode: 'add' }
  })
  await wrapper.setProps({ open: true })
  const vm = wrapper.vm as any
  vm.state.logged_at = '12:30'
  await vm.onSubmit()
  expect(request.mock.lastCall?.[1].body.item.logged_at).toBe('12:30')
})

it('preserves local food labels when the browser cannot resolve the zone', async () => {
  athlete.timezone = 'Europe/Berln'
  const wrapper = await mountSuspended(WindowBlock, {
    shallow: true,
    props: {
      type: 'DAILY_BASE',
      title: 'Lunch',
      startTime: '2027-03-28T11:00:00Z',
      endTime: '2027-03-28T13:00:00Z',
      targetCarbs: 50,
      targetProtein: 0,
      targetFat: 0,
      items: []
    }
  })
  const vm = wrapper.vm as any
  expect(vm.getItemTime({ logged_at: '12:30' })).toBe('12:30')
  expect(vm.getItemTime({ logged_at: '2027-03-28T12:30:00' })).toBe('12:30')
})

it('uses UTC consistently for recovery display and edits in an unknown zone', async () => {
  athlete.timezone = 'Europe/Berln'
  const wrapper = await mountSuspended(Slideover, {
    shallow: true,
    props: { open: false, item: null, createMode: true, createDate: '2027-03-28T11:00Z' }
  })
  await wrapper.setProps({ open: true })
  const vm = wrapper.vm as any
  expect(vm.journeyForm.timestamp).toBe('2027-03-28T11:00')
  vm.journeyForm.timestamp = '2027-03-28T12:30'
  await vm.handleSave()
  expect(request.mock.lastCall?.[1].body.timestamp).toBe('2027-03-28T12:30:00.000Z')
})

it('does not record a workout at a skipped planned start time', async () => {
  const wrapper = await mountSuspended(PlannedWorkoutModal, {
    shallow: true,
    props: {
      modelValue: true,
      plannedWorkout: { id: 'p', date: '2027-03-28T00:00:00Z', startTime: '02:30', type: 'Ride' }
    }
  })
  const vm = wrapper.vm as any
  vm.manualWorkout.title = 'Ride'
  vm.manualWorkout.durationMinutes = 60
  await vm.createManualWorkout()
  expect(request.mock.calls.filter(([url]) => url === '/api/workouts/manual')).toEqual([])
  expect(toast.add).toHaveBeenCalledWith(
    expect.objectContaining({ description: 'log_skipped_time', color: 'error' })
  )
  await wrapper.setProps({
    plannedWorkout: { id: 'p', date: '2027-03-28T00:00:00Z', startTime: '03:30', type: 'Ride' }
  })
  await vm.createManualWorkout()
  expect(request).toHaveBeenCalledWith(
    '/api/workouts/manual',
    expect.objectContaining({
      body: expect.objectContaining({ date: '2027-03-28T01:30:00.000Z' })
    })
  )
})
