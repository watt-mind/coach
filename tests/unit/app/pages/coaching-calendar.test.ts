// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { ref } from 'vue'
import type { Window } from 'happy-dom'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import CoachCalendarPanel from '../../../../app/components/coaching/CoachCalendarPanel.vue'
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

it('repeats a failed creation with its id and starts the next one with another (CW-1508)', async () => {
  const state = await mountCalendar()
  const answers = [Promise.reject(new Error('offline')), Promise.resolve({}), Promise.resolve({})]
  answers[0]!.catch(() => {})
  fetchMock.mockImplementation((_url: string, options: any) =>
    options?.method === 'POST' ? answers.shift() : Promise.resolve(template)
  )
  for (let i = 0; i < 3; i++) {
    await state.onDuplicatePlannedWorkout({
      sourceAthleteId: 'b',
      targetAthleteId: 'a',
      workoutId: 'w',
      date: new Date(date)
    })
  }
  const ids = fetchMock.mock.calls
    .filter(([, options]) => options?.method === 'POST')
    .map(([, options]) => options.body.creationId)
  expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/)
  expect(ids[1]).toBe(ids[0])
  expect(ids[2]).not.toBe(ids[0])
})

it('adds another workout once the panel shows the first one (CW-1508)', async () => {
  const state = await mountCalendar()
  const ids: string[] = []
  fetchMock.mockImplementation(async (url: string, options: any) => {
    if (options?.method === 'POST') {
      ids.push(options.body.creationId)
      throw new Error('offline')
    }
    return url.endsWith('/calendar') ? { activities: [{ id: ids[0] }] } : template
  })
  const drop = { athleteId: 'a', template, date: new Date(date) }
  await state.onScheduleTemplate(drop)
  await state.onScheduleTemplate(drop)
  expect(ids[1]).toBe(ids[0])
  state.primaryAthleteId = 'a'
  await state.fetchPanel('primary')
  await state.onScheduleTemplate(drop)
  expect(ids[2]).not.toBe(ids[0])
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

it('keeps the prescribed distance and time when scheduling a session from a plan', async () => {
  const state = await mountCalendar()
  const session = {
    ...template,
    type: 'Swim',
    distanceMeters: 2400,
    startTime: '06:30',
    durationSec: 3600,
    fuelingStrategy: 'TRAIN_LOW',
    date: '1970-01-05',
    trainingWeekId: 'original'
  }
  await state.onQuickScheduleTemplate({ template: session, date, athleteId: 'a' })
  const [url, { body }] = fetchMock.mock.calls.find(([, options]) => options?.method === 'POST')!
  expect(url).toBe('/api/coaching/athletes/a/planned-workouts')
  expect(body).toMatchObject({
    date,
    distanceMeters: 2400,
    startTime: '06:30',
    fuelingStrategy: 'TRAIN_LOW'
  })
  expect(body).not.toHaveProperty('trainingWeekId')
})

it.each(['completed', 'planned'])(
  'discards a late %s preview after changing athletes',
  async (source) => {
    const state = await mountCalendar()
    state.primaryAthleteId = 'first'
    await flushPromises()
    const slow = Promise.withResolvers<unknown>()
    fetchMock.mockReturnValueOnce(slow.promise)
    const preview = state.onActivityClick('first', { source, id: 'old' })
    state.primaryAthleteId = 'second'
    await flushPromises()
    slow.resolve({ id: 'old' })
    await preview
    expect(state.showPlannedWorkoutModal).toBe(false)
    expect(state.showWorkoutPreviewModal).toBe(false)
  }
)

it('shows the athlete’s local calendar day in the completed workout preview', async () => {
  fetchMock.mockResolvedValue([])
  vi.stubGlobal('$fetch', fetchMock)
  const wrapper = await mountSuspended(Calendar, {
    shallow: true,
    global: {
      stubs: {
        UDashboardPanel: { template: '<div><slot name="body" /></div>' },
        UModal: { props: ['open'], template: '<div v-if="open"><slot name="body" /></div>' }
      }
    }
  })
  unmount = () => wrapper.unmount()
  const page = (wrapper.vm as any).$.setupState
  await flushPromises()
  page.athletes = [{ athleteId: 'a', athlete: { id: 'a', timezone: 'America/Los_Angeles' } }]
  fetchMock.mockResolvedValue({ id: 'ride', date: '2026-03-09T03:00Z', title: 'Late ride' })
  await page.onActivityClick('a', { source: 'completed', id: 'ride', dateKey: '2026-03-08' })
  await flushPromises()
  expect(wrapper.text()).toContain('Late ride')
  expect(wrapper.text()).toContain('Mar 8, 2026')
})

it('identifies athletes without names and namesakes in the scheduling and copy menus', async () => {
  const page = await mountCalendar()
  page.athletes = ['Alex', 'Alex', null, 'Bea'].map((name, i) => ({
    athleteId: String(i),
    athlete: { id: String(i), name, email: `athlete${i}@example.test` }
  }))
  page.primaryAthleteId = '0'
  page.isSplitView = true
  page.secondaryAthleteId = '2'
  const labels = (options: { label: string }[]) => options.map(({ label }) => label)
  expect(labels(page.athletePickerOptions)).toEqual([
    'Alex (athlete0@example.test)',
    'Alex (athlete1@example.test)',
    'athlete2@example.test',
    'Bea'
  ])
  expect(labels(page.comparisonAthletePickerOptions)).toEqual(
    labels(page.athletePickerOptions).slice(1)
  )
  expect(page.workoutDrawerScheduleTargets[0].label).toContain('athlete0@example.test')
  expect(page.workoutDrawerScheduleTargets[7].label).toContain('athlete2@example.test')
})

it('offers the primary athlete as a copy destination from the comparison calendar', async () => {
  const { happyDOM } = window as unknown as Window
  const width = window.innerWidth
  happyDOM.setViewport({ width: 1280 })
  onTestFinished(() => happyDOM.setViewport({ width }))
  const athletes = ['a', 'b'].map((id) => ({ athleteId: id, athlete: { id, name: id } }))
  fetchMock.mockImplementation(async (url: string) =>
    url === '/api/coaching/athletes' ? athletes : []
  )
  vi.stubGlobal('$fetch', fetchMock)
  const wrapper = await mountSuspended(Calendar, {
    shallow: true,
    global: {
      stubs: {
        UDashboardPanel: { template: '<div><slot name="body" /></div>' },
        CoachCalendarPanel: false,
        CoachingCoachCalendarPanel: false
      }
    }
  })
  unmount = () => wrapper.unmount()
  const page = (wrapper.vm as any).$.setupState
  await flushPromises()
  page.toggleCompare('b')
  await flushPromises()
  const panels = wrapper.findAllComponents(CoachCalendarPanel)
  expect(panels).toHaveLength(2)
  const targets = panels.map((panel) =>
    (panel.vm as any).copyTargets.map((target: any) => target.value)
  )
  expect(targets).toEqual([['b'], ['a']])
})
