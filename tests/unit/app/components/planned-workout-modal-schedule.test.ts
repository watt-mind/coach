// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PlannedWorkoutModal from '../../../../app/components/PlannedWorkoutModal.vue'

const { addToast } = vi.hoisted(() => ({ addToast: vi.fn() }))
mockNuxtImport('useToast', () => () => ({ add: addToast }))
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => computed(() => ({ getLanguage: () => 'en' }))
}))

const planned = (id: string, date: string) => ({
  id,
  title: 'Run',
  type: 'Run',
  date: `${date}T00:00:00.000Z`,
  startTime: '07:00'
})
const mountModal = () =>
  mountSuspended(PlannedWorkoutModal, {
    shallow: true,
    props: { modelValue: true, plannedWorkout: planned('w1', '2026-12-28') }
  })

describe('planned workout modal (CW-1410)', () => {
  beforeEach(() => addToast.mockClear())
  afterEach(() => vi.unstubAllGlobals())

  const saveTime = async (fetch: any) => {
    vi.stubGlobal('$fetch', fetch)
    const wrapper = await mountModal()
    const vm = wrapper.vm as any
    vm.openTimeModal()
    vm.timeForm.startTime = '09:00'
    await vm.submitTime()
    return wrapper
  }

  it('sends the schedule it was opened with', async () => {
    const fetch = vi.fn().mockResolvedValue({ syncStatus: 'synced' })
    await saveTime(fetch)
    const patch = fetch.mock.calls.find(([, options]) => options?.method === 'PATCH')
    expect(patch![1].body).toEqual({
      date: '2026-12-28',
      startTime: '09:00',
      sourceDate: '2026-12-28',
      sourceStartTime: '07:00'
    })
    expect(addToast).toHaveBeenCalledWith(expect.objectContaining({ color: 'success' }))
  })

  it.each([
    [false, 'toast_schedule_pending_desc'],
    [true, 'toast_schedule_conflict_desc']
  ])('warns when Intervals.icu does not have it yet (conflict: %s)', async (syncConflict, text) => {
    await saveTime(vi.fn().mockResolvedValue({ syncStatus: 'pending', workout: { syncConflict } }))
    expect(addToast).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ color: 'warning', description: text })
    )
  })

  it('confirms skipping a session and refreshes the calendar without completing it', async () => {
    const fetch = vi.fn().mockResolvedValue({ success: true })
    vi.stubGlobal('$fetch', fetch)
    const workout = planned('w1', '2026-12-28')
    const wrapper = await mountSuspended(PlannedWorkoutModal, {
      props: { modelValue: true, plannedWorkout: workout },
      global: {
        stubs: {
          UModal: { template: '<div><slot name="body" /></div>' },
          UiSaveModal: {
            props: ['open'],
            template: '<div v-if="open"><slot name="footer" /></div>'
          }
        }
      }
    })
    const button = (label: string) => wrapper.findAll('button').find((b) => b.text() === label)
    expect(button('modal_skip')).toBeDefined()
    await button('modal_skip')!.trigger('click')
    expect(fetch).not.toHaveBeenCalledWith('/api/planned-workouts/w1/skip', expect.anything())
    await button('modal_confirm')!.trigger('click')
    await flushPromises()
    expect(fetch).toHaveBeenCalledWith(
      '/api/planned-workouts/w1/skip',
      expect.objectContaining({ method: 'POST' })
    )
    expect(wrapper.emitted('completed')).toEqual([['w1']])
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])

    await wrapper.setProps({ plannedWorkout: { ...workout, completionStatus: 'SKIPPED' } })
    expect(wrapper.text()).toContain('detail_skipped')
    expect(button('modal_skip')).toBeUndefined()
    wrapper.unmount()
  })

  it('takes back a workout that was marked as done, unless an activity completes it', async () => {
    const fetch = vi.fn().mockResolvedValue({ success: true })
    vi.stubGlobal('$fetch', fetch)
    const wrapper = await mountModal()
    await (wrapper.vm as any).undoCompletion()
    expect(fetch).toHaveBeenCalledWith('/api/planned-workouts/w1/reopen', { method: 'POST' })
    expect(wrapper.emitted('completed')).toEqual([['w1']])
  })

  it.each([
    [null, { expectUnlinked: true }],
    ['other', { expectedPlannedWorkoutId: 'other' }]
  ])('tells which link the picked activity showed (%s)', async (plannedWorkoutId, expected) => {
    const fetch = vi.fn().mockResolvedValue({ success: true })
    vi.stubGlobal('$fetch', fetch)
    const wrapper = await mountModal()
    const vm = wrapper.vm as any
    vm.availableWorkouts = [{ id: 'x', plannedWorkoutId }]
    vm.selectWorkout('x')
    await vm.markComplete()
    expect(fetch).toHaveBeenCalledWith('/api/planned-workouts/w1/complete', {
      method: 'POST',
      body: { workoutId: 'x', ...expected }
    })
  })

  it('knows a workout of a future day', async () => {
    const wrapper = await mountModal()
    const vm = wrapper.vm as any
    await wrapper.setProps({ plannedWorkout: planned('w1', '2999-01-01') })
    expect(vm.isOnFutureDay).toBe(true)
    await wrapper.setProps({ plannedWorkout: planned('w1', '2020-01-01') })
    expect(vm.isOnFutureDay).toBe(false)
  })

  it('can be marked as done once its day has come, while it stays open', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
    vi.setSystemTime(new Date('2026-12-30T23:59:50Z'))
    try {
      const wrapper = await mountModal()
      const vm = wrapper.vm as any
      await wrapper.setProps({ plannedWorkout: planned('w1', '2026-12-31') })
      expect(vm.isOnFutureDay).toBe(true)

      // Past midnight in every timezone
      await vi.advanceTimersByTimeAsync(26 * 3_600_000)
      expect(vm.isOnFutureDay).toBe(false)
      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('refreshes and closes an outdated view', async () => {
    const outdated = Object.assign(new Error('409'), { statusCode: 409 })
    const wrapper = await saveTime(
      vi.fn(async (_url: string, options?: any) => {
        if (options?.method === 'PATCH') throw outdated
        return {}
      })
    )
    expect(wrapper.emitted('completed')).toEqual([['w1']])
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
  })

  it('keeps the activities of the shown day when those of another arrive late', async () => {
    const answers: Record<string, (value: unknown) => void> = {}
    vi.stubGlobal(
      '$fetch',
      vi.fn((url: string) => new Promise((resolve) => (answers[url.split('date=')[1]!] = resolve)))
    )
    const wrapper = await mountModal()
    const vm = wrapper.vm as any
    void vm.fetchAvailableWorkouts()
    await wrapper.setProps({ plannedWorkout: planned('w2', '2026-12-29') })
    void vm.fetchAvailableWorkouts()

    answers['2026-12-28']!([{ id: 'other day' }])
    await flushPromises()
    expect(vm.availableWorkouts).toEqual([])
    expect(vm.loadingWorkouts).toBe(true)

    answers['2026-12-29']!([{ id: 'ride' }])
    await flushPromises()
    expect(vm.availableWorkouts).toEqual([{ id: 'ride' }])
  })
})

describe('note dialogs', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('saves the title and text of a note and speaks of a note', async () => {
    addToast.mockClear()
    const fetch = vi.fn().mockResolvedValue({ syncStatus: 'local' })
    vi.stubGlobal('$fetch', fetch)
    const wrapper = await mountSuspended(PlannedWorkoutModal, {
      shallow: true,
      props: {
        modelValue: true,
        endpointBase: '/api/coaching/athletes/a1/planned-workouts',
        plannedWorkout: { ...planned('n1', '2026-12-28'), type: 'Note', description: 'Old' }
      }
    })
    const vm = wrapper.vm as any
    vm.openNoteModal()
    expect(vm.noteForm).toEqual({ title: 'Run', description: 'Old' })
    vm.noteForm.title = '  '
    await vm.saveNote()
    expect(fetch.mock.calls.filter(([, options]) => options?.method)).toEqual([])

    Object.assign(vm.noteForm, { title: ' Travel ', description: '' })
    await vm.saveNote()
    expect(fetch).toHaveBeenCalledWith('/api/coaching/athletes/a1/planned-workouts/n1', {
      method: 'PATCH',
      timeout: 60_000,
      body: { title: 'Travel', description: '' }
    })
    expect(addToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'modal_note_saved' }))
    expect(wrapper.emitted('completed')).toEqual([['n1']])
    expect(wrapper.html()).toContain('modal_note_delete_desc')
    expect(wrapper.html()).not.toContain('modal_delete_desc')
  })
})

describe('planned workout modal activity lookup', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('tells a failed lookup from a day without workouts, and tries again', async () => {
    let offline = true
    vi.stubGlobal('$fetch', async () => {
      if (offline) throw new Error('offline')
      return []
    })
    const wrapper = await mountModal()
    const vm = wrapper.vm as any
    await vm.fetchAvailableWorkouts()
    expect(vm.workoutsFailed).toBe(true)

    offline = false
    await vm.fetchAvailableWorkouts()
    expect(vm.workoutsFailed).toBe(false)
  })
})

describe('a note that is being saved', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('takes no typing that the save would drop', async () => {
    const fetchMock = vi.fn((_url: string, _options?: any) => new Promise(() => {}))
    vi.stubGlobal('$fetch', fetchMock)
    const wrapper = await mountSuspended(PlannedWorkoutModal, {
      shallow: true,
      props: { modelValue: true, plannedWorkout: { ...planned('n1', '2026-12-28'), type: 'Note' } },
      global: {
        renderStubDefaultSlot: true,
        stubs: {
          UModal: { template: '<div><slot name="body" /></div>' },
          UFormField: { template: '<div><slot /></div>' }
        }
      }
    })
    const vm = wrapper.vm as any
    vm.openNoteModal()
    await flushPromises()
    const text = () => wrapper.findAllComponents({ name: 'UTextarea' }).at(-1)!
    expect(text().props('disabled')).toBe(false)
    void vm.saveNote()
    await flushPromises()
    expect(text().props('disabled')).toBe(true)
    // Else a request without an answer would keep it locked
    expect(fetchMock.mock.lastCall?.[1]).toHaveProperty('timeout')
  })
})

it('shows a planned load of zero', async () => {
  const wrapper = await mountSuspended(PlannedWorkoutModal, {
    props: { modelValue: true, plannedWorkout: { ...planned('w1', '2026-12-28'), tss: 0 } },
    global: { stubs: { UModal: { template: '<div><slot name="body" /></div>' } } }
  })
  expect(wrapper.text()).toContain('modal_intensity_tss')
})

it.each([
  ['confirmDelete', 'executeDelete', 'showDeleteConfirm'],
  ['confirmStatusChange', 'saveStatusChange', 'showStatusConfirm']
])('keeps %s open on failure and closes it on retry', async (open, submit, visible) => {
  const request = vi.fn().mockResolvedValue({})
  vi.stubGlobal('$fetch', request)
  const vm = (await mountModal()).vm as any
  await flushPromises()
  vm[open]()
  request.mockRejectedValueOnce(new Error('offline'))
  await vm[submit]()
  expect(vm[visible]).toBe(true)
  expect(vm.loading).toBe(false)
  await vm[submit]()
  expect(vm[visible]).toBe(false)
  vi.unstubAllGlobals()
})
