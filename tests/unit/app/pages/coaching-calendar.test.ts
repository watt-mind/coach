// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import Calendar from '../../../../app/pages/coaching/calendar.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => {
    const t = (key: string) => key
    t.value = t
    return { t }
  },
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))
mockNuxtImport('useLibrarySource', () => () => ({ source: ref('athlete') }))
mockNuxtImport('useFormat', () => () => ({
  formatDateUTC: (date: Date) => date.toISOString().slice(0, 10),
  getUserLocalDate: () => new Date('2026-03-01')
}))
const fetchMock = vi.fn()
let unmount: () => void
afterEach(() => {
  unmount?.()
  vi.unstubAllGlobals()
  fetchMock.mockReset()
})
async function mountCalendar() {
  fetchMock.mockResolvedValue([])
  vi.stubGlobal('$fetch', fetchMock)
  const wrapper = await mountSuspended(Calendar, { shallow: true })
  unmount = () => wrapper.unmount()
  await flushPromises()
  return (wrapper.vm as any).$.setupState
}
const template = { id: 'w', title: 'Swim' }
const date = '2026-03-01'
it.each(['picker', 'quick', 'copy'])(
  'only creates one workout on repeated %s submissions',
  async (action) => {
    const state = await mountCalendar()
    const pending = Promise.withResolvers<unknown>()
    fetchMock.mockImplementation(async (url: string, options: any) =>
      options?.method === 'POST' ? pending.promise : template
    )
    state.openTemplateCalendarPicker({ template })
    state.calendarPickerAthleteId = 'a'
    function submit() {
      if (action === 'picker') return state.confirmTemplateCalendarPicker()
      if (action === 'quick')
        return state.onQuickScheduleTemplate({ template, date, athleteId: 'a' })
      return state.onDuplicatePlannedWorkout({
        sourceAthleteId: 'b',
        targetAthleteId: 'a',
        workoutId: 'w',
        date: new Date(date)
      })
    }
    const first = submit()
    const second = submit()
    await flushPromises()
    const writes = () => fetchMock.mock.calls.filter(([, options]) => options?.method === 'POST')
    expect(writes()).toHaveLength(1)
    if (action === 'picker') expect(state.scheduling).toBe(true)
    pending.resolve(undefined)
    await Promise.all([first, second])
    if (action === 'picker') expect(state.scheduling).toBe(false)
    await submit()
    expect(writes()).toHaveLength(2)
  }
)

it('reloads shared plans and favorites when the plan tab changes', async () => {
  const state = await mountCalendar()
  for (const type of ['favorites', 'team', 'public', 'my']) {
    fetchMock.mockClear()
    state.planTab = type === 'my' ? 'all' : type
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledWith('/api/library/plans', {
      query: { scope: 'athlete', type }
    })
  }
})

it('identifies both years of a week spanning New Year in the toolbar', async () => {
  const state = await mountCalendar()
  state.setPanelDate('primary', new Date('2027-01-01'))
  expect(state.toolbarLabel).toMatch(/2026.*2027/)
})

it('copies the fueling plan between athletes without carrying completion or sync state', async () => {
  const state = await mountCalendar()
  fetchMock.mockResolvedValue({
    ...template,
    fuelingStrategy: 'TRAIN_LOW',
    distanceMeters: 2400,
    completed: true,
    externalId: '42',
    shareToken: 'source',
    syncStatus: 'SYNCED'
  })
  await state.onDuplicatePlannedWorkout({
    sourceAthleteId: 'b',
    targetAthleteId: 'a',
    workoutId: 'w',
    date: new Date(date)
  })
  const [, { body }] = fetchMock.mock.calls.find(([, options]) => options?.method === 'POST')!
  expect(body.fuelingStrategy).toBe('TRAIN_LOW')
  expect(body.distanceMeters).toBe(2400)
  for (const field of ['completed', 'externalId', 'shareToken', 'syncStatus']) {
    expect(body).not.toHaveProperty(field)
  }
})
