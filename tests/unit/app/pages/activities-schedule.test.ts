// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDayNutrition, getDayWellness } from '../../../../app/composables/useCalendarActivity'
import ActivitiesPage from '../../../../app/pages/activities.vue'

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
      return String(url).includes('/api/calendar') ? calendar : []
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
})
