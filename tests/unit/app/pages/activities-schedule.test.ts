// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { computed } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDayNutrition, getDayWellness } from '../../../../app/composables/useCalendarActivity'
import ActivitiesPage from '../../../../app/pages/activities.vue'
import { MIDNIGHT_SPREAD_MS } from '../../../../app/composables/useZonedDay'

enableAutoUnmount(afterEach)

const { addToast } = vi.hoisted(() => ({ addToast: vi.fn() }))
mockNuxtImport('useToast', () => () => ({ add: addToast }))
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => computed(() => ({ getLanguage: () => 'en' }))
}))

const calendar = {
  activities: [
    {
      id: 'note',
      source: 'note',
      type: 'Note',
      date: '2026-12-08T00:00:00.000Z',
      endDate: '2026-12-10T00:00:00.000Z'
    }
  ],
  wellnessByDate: { '2026-12-08': { hrv: 60 }, '2026-12-09': { hrv: 70 } },
  nutritionByDate: { '2026-12-08': { calories: 2000 } }
}

describe('calendar page (CW-1410)', () => {
  let respond: (url: string, options?: any) => unknown
  let fetchMock: any
  const calls = (method: string) =>
    fetchMock.mock.calls.filter(([, options]: any) => options?.method === method)

  beforeEach(() => {
    addToast.mockClear()
    respond = () => ({})
    fetchMock = vi.fn(async (url: string, options?: any) => {
      if (options?.method === 'POST' || options?.method === 'PATCH') return respond(url, options)
      return String(url).includes('/api/calendar') ? { ...calendar } : []
    })
    vi.stubGlobal('$fetch', fetchMock)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    clearNuxtData()
  })

  const mountPage = async () => {
    const wrapper = await mountSuspended(ActivitiesPage, { shallow: true })
    const vm = wrapper.vm as any
    vm.currentDate = new Date('2026-12-10')
    await flushPromises()
    return vm
  }

  // First, so that nothing an earlier page left behind reloads the calendar
  it('asks for the statuses again at midnight (CW-1441)', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
    vi.setSystemTime(new Date('2026-12-10T23:59:50Z'))
    try {
      await mountPage()
      const loads = () =>
        fetchMock.mock.calls.filter(([url]: any) => String(url).includes('/api/calendar')).length
      const before = loads()

      await vi.advanceTimersByTimeAsync(10_000 + MIDNIGHT_SPREAD_MS)
      await flushPromises()

      expect(loads()).toBeGreaterThan(before)
    } finally {
      vi.useRealTimers()
    }
  })

  it('retries the same library copy after a lost reply', async () => {
    const vm = await mountPage()
    const ride = { id: 'w1', source: 'completed', title: 'Ride' }
    respond = () => {
      throw new Error('offline')
    }
    await vm.saveActivityToLibrary(ride)
    respond = () => ({})
    await vm.saveActivityToLibrary(ride)
    await vm.saveActivityToLibrary(ride)
    const [first, retry, fresh] = calls('POST').map(([, request]: any) => request.body.creationId)
    expect(first).toBeTruthy()
    expect(retry).toBe(first)
    expect(fresh).not.toBe(first)
  })

  it.each(['link', 'merge', 'match'])('locks the calendar confirmation during %s', async (kind) => {
    const wrapper = await mountSuspended(ActivitiesPage, {
      shallow: true,
      global: {
        stubs: {
          UiSaveModal: false,
          UModal: {
            props: ['open', 'dismissible', 'close'],
            template:
              '<div v-if="open" data-dialog :data-locked="dismissible === false && close === false"><slot name="body"/></div>'
          }
        }
      }
    })
    const vm = wrapper.vm as any
    const request = Promise.withResolvers<never>()
    respond = () => request.promise
    const done = { id: 'done', source: 'completed', title: 'Ride' }
    let sending
    if (kind === 'link') {
      vm.onLinkActivity({ planned: { id: 'plan' }, completed: done })
      sending = vm.confirmLink()
    } else if (kind === 'merge') {
      vm.onMergeActivity({ source: done, target: { ...done, id: 'other' } })
      sending = vm.confirmMerge()
    } else {
      vm.showMatcherModal = true
      await flushPromises()
      wrapper.getComponent({ name: 'WorkoutMatcher' }).vm.$emit('update:matching', true)
    }
    await flushPromises()
    expect(wrapper.get('[data-dialog]').attributes('data-locked')).toBe('true')
    if (kind !== 'match') {
      request.reject(new Error('offline'))
      await sending
      await flushPromises()
      expect(wrapper.get('[data-dialog]').attributes('data-locked')).toBe('false')
    }
  })

  it('saves one library template for a double tap', async () => {
    const vm = await mountPage()
    const ride = { id: 'w1', source: 'completed', title: 'Ride' }
    await Promise.all([vm.saveActivityToLibrary(ride), vm.saveActivityToLibrary(ride)])
    expect(calls('POST')).toHaveLength(1)

    await vm.saveActivityToLibrary(ride)
    expect(calls('POST')).toHaveLength(2)
  })

  it('shows each day of a long note with its own wellness and nutrition', async () => {
    const vm = await mountPage()
    const days = ['08', '09', '10'].map((day) =>
      vm.calendarDays.find((d: any) => d.date.toISOString().startsWith(`2026-12-${day}`))
    )
    expect(days.map((d) => d.activities.map((a: any) => a.id))).toEqual([
      ['note'],
      ['note'],
      ['note']
    ])
    expect(days.map((d) => getDayWellness(d.activities))).toEqual([{ hrv: 60 }, { hrv: 70 }, null])
    expect(days.map((d) => getDayNutrition(d.activities))).toEqual([{ calories: 2000 }, null, null])
  })

  it('adds a library workout once on a double click', async () => {
    const vm = await mountPage()
    let finish!: (value: unknown) => void
    respond = () => new Promise((resolve) => (finish = resolve))
    const template = { id: 't1', title: 'Tempo' }
    vm.openTemplateCalendarPicker({ template })
    const clicks = [vm.confirmTemplateCalendarPicker(), vm.confirmTemplateCalendarPicker()]
    expect(vm.isSchedulingTemplate).toBe(true)
    finish({})
    await Promise.all(clicks)
    expect(calls('POST')).toHaveLength(1)
    expect(vm.showTemplateCalendarPicker).toBe(false)

    respond = () => ({})
    const drop = { template, date: new Date('2026-12-20') }
    await Promise.all([vm.onScheduleTemplate(drop), vm.onScheduleTemplate(drop)])
    expect(calls('POST')).toHaveLength(2)
    await vm.onScheduleTemplate(drop)
    expect(calls('POST')).toHaveLength(3)
  })

  it('repeats a failed creation with its id, for that day only (CW-1508)', async () => {
    const vm = await mountPage()
    const template = { id: 't1', title: 'Tempo' }
    const drop = { template, date: new Date('2026-12-20') }
    respond = () => Promise.reject(new Error('offline'))
    await vm.onScheduleTemplate(drop)
    respond = () => ({})
    await vm.onScheduleTemplate({ template, date: new Date('2026-12-21') })
    await vm.onScheduleTemplate(drop)
    await vm.onScheduleTemplate(drop)
    const ids = calls('POST').map(([, options]: any) => options.body.creationId)
    expect(ids[2]).toBe(ids[0])
    expect(new Set(ids).size).toBe(3)
  })

  it('adds another workout once the calendar shows the first one (CW-1508)', async () => {
    const vm = await mountPage()
    const drop = { template: { id: 't1', title: 'Tempo' }, date: new Date('2026-12-20') }
    respond = () => Promise.reject(new Error('offline'))
    await vm.onScheduleTemplate(drop)
    const ids = () => calls('POST').map(([, options]: any) => options.body.creationId)
    calendar.activities.push({
      id: ids()[0],
      source: 'planned',
      date: '2026-12-20T00:00:00.000Z'
    } as any)
    try {
      await vm.safeRefresh()
      await flushPromises()
      await vm.onScheduleTemplate(drop)
      expect(new Set(ids()).size).toBe(2)
    } finally {
      calendar.activities.splice(1)
    }
  })

  it('sends the day a dragged workout was on and warns while it is unpublished', async () => {
    const vm = await mountPage()
    respond = () => ({ syncStatus: 'pending', workout: {} })
    await vm.onRescheduleActivity({
      activity: { id: 'w1', source: 'planned', date: '2026-12-08T00:00:00.000Z' },
      date: new Date('2026-12-11')
    })
    expect((calls('PATCH')[0] as any)[1].body).toEqual({
      date: '2026-12-11',
      sourceDate: '2026-12-08'
    })
    expect(addToast).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ color: 'warning', description: 'toast_schedule_pending_desc' })
    )
  })

  it('asks before linking a recording dropped onto its plan in the narrow calendar', async () => {
    const date = '2026-12-09T00:00:00.000Z'
    const ride = { id: 'ride', title: 'Harbour ride', source: 'completed', type: 'Ride', date }
    const plan = { id: 'plan', title: 'Tempo', source: 'planned', type: 'Ride', date }
    calendar.activities.push(ride as any, plan as any)
    try {
      const wrapper = await mountSuspended(ActivitiesPage, {
        shallow: true,
        global: {
          stubs: {
            UDashboardPanel: { template: '<div><slot name="body" /></div>' },
            ClientOnly: { template: '<slot />' }
          }
        }
      })
      const vm = wrapper.vm as any
      vm.currentDate = new Date(date)
      await flushPromises()
      const cards = wrapper.findAll('[data-mobile-day-key="2026-12-09"] [data-mouse-shortcut]')
      const recording = cards.find((card) => card.text().includes(ride.title))!
      const planned = cards.find((card) => card.text().includes(plan.title))!
      expect(recording.attributes('draggable')).toBe('true')
      await recording.trigger('dragstart')
      await planned.trigger('drop')
      expect(vm.showLinkModal).toBe(true)
      expect(vm.linkCompleted.id).toBe(ride.id)
      expect(vm.linkPlanned.id).toBe(plan.id)
      expect(calls('POST')).toEqual([])
    } finally {
      calendar.activities.splice(1)
    }
  })

  it('says which link a dragged plan expects to replace', async () => {
    const vm = await mountPage()
    for (const [completed, expected] of [
      [{ id: 'w1' }, { expectUnlinked: true }],
      [{ id: 'w1', plannedWorkoutId: 'old' }, { expectedPlannedWorkoutId: 'old' }]
    ]) {
      vm.onLinkActivity({ planned: { id: 'p1' }, completed })
      await vm.confirmLink()
      expect(calls('POST').at(-1)![1].body).toEqual({ plannedWorkoutId: 'p1', ...expected })
    }
  })

  it('compares the week with the plans of linked sessions too (CW-1441)', async () => {
    const plan = { id: 'p1', date: '2026-12-09T00:00:00.000Z', structuredWorkout: { steps: [] } }
    const ride = { source: 'completed', linkedPlannedWorkout: plan }
    calendar.activities.push(
      { ...ride, id: 'w1', date: '2026-12-09T10:00:00.000Z' } as any,
      { ...ride, id: 'w2', date: '2026-12-09T15:00:00.000Z' } as any
    )
    try {
      const vm = await mountPage()
      const week = vm.calendarDays.filter(
        (d: any) => d.date >= new Date('2026-12-07') && d.date <= new Date('2026-12-13')
      )
      vm.openWeekZoneDetail(week)
      expect(vm.selectedWeekData.plannedActivities).toEqual([plan])
    } finally {
      calendar.activities.splice(1)
    }
  })

  it('finds a session by the sport and status that the list shows', async () => {
    calendar.activities.push({
      id: 'r1',
      source: 'completed',
      type: 'VirtualRide',
      status: 'completed_plan',
      title: 'Tempo',
      date: '2026-12-09T10:00:00.000Z'
    } as any)
    try {
      const vm = await mountPage()
      for (const search of ['Virtual Ride', 'virtualride', 'Completed Plan']) {
        vm.tableSearch = search
        expect(vm.sortedActivities.map((a: any) => a.id)).toEqual(['r1'])
      }
    } finally {
      calendar.activities.splice(1)
    }
  })

  it('keeps the newer answer for the open workout when an older one is late', async () => {
    const vm = await mountPage()
    vm.selectedPlannedWorkout = { id: 'w1', title: 'Opened' }
    vm.showPlannedWorkoutModal = true
    let answerSlow!: (value: unknown) => void
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => (answerSlow = resolve)))
    const slow = vm.refreshQuickView()
    fetchMock.mockImplementationOnce(async () => ({ id: 'w1', title: 'New' }))
    await vm.refreshQuickView()
    answerSlow({ id: 'w1', title: 'Old' })
    await slow
    expect(vm.selectedPlannedWorkout.title).toBe('New')
  })

  it('reloads the open workout and closes it once it is deleted', async () => {
    const vm = await mountPage()
    vm.selectedPlannedWorkout = { id: 'w1', date: '2026-12-08' }
    vm.showPlannedWorkoutModal = true

    fetchMock.mockImplementationOnce(async () => ({ id: 'w1', date: '2026-12-10' }))
    await vm.refreshQuickView()
    expect(vm.selectedPlannedWorkout.date).toBe('2026-12-10')

    fetchMock.mockImplementationOnce(async () => {
      throw Object.assign(new Error('gone'), { statusCode: 404 })
    })
    await vm.refreshQuickView()
    expect(vm.showPlannedWorkoutModal).toBe(false)
  })
})
