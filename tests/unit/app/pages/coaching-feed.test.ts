// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import Overview from '../../../../app/pages/coaching/index.vue'
import Calendar from '../../../../app/pages/coaching/calendar.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => {
    const t = (key: string) => key
    t.value = t
    return { t }
  },
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))
const route = { query: {} }
mockNuxtImport('useRoute', () => () => route)
mockNuxtImport('useLibrarySource', () => () => ({ source: ref('athlete') }))
mockNuxtImport('useFormat', () => () => ({
  getUserLocalDate: () => new Date('2026-03-19')
}))

afterEach(() => vi.unstubAllGlobals())

it('opens a feed recording on its local Sunday even weeks later', async () => {
  const athlete = { id: 'a', timezone: 'America/Los_Angeles' }
  const workout = { id: 'late', date: '2026-03-09T03:00Z' }
  const fetchMock = vi.fn(async (url: string) => {
    if (url === '/api/coaching/overview')
      return {
        weekDays: [],
        athletes: [{ id: 'a', fullData: athlete }],
        feed: [
          {
            ...workout,
            type: 'workout',
            athlete: { id: 'a' },
            link: '/coaching/calendar?athlete=a'
          }
        ]
      }
    if (url === '/api/coaching/athletes') return [{ athleteId: 'a', athlete }]
    if (url === '/api/coaching/athletes/a/workouts/late') return workout
    return []
  })
  vi.stubGlobal('$fetch', fetchMock)
  const overview = await mountSuspended(Overview, {
    shallow: true,
    global: {
      stubs: {
        UDashboardPanel: { template: '<div><slot name="body" /></div>' },
        CoachingActivityFeed: { props: ['feed'], template: '<a :href="feed[0].link" />' }
      }
    }
  })
  await flushPromises()
  const link = overview.get('a').attributes('href')
  overview.unmount()

  route.query = Object.fromEntries(new URL(link!, 'http://localhost').searchParams)
  expect(route.query).toEqual({ athlete: 'a', completed: 'late', date: '2026-03-08' })
  const calendar = await mountSuspended(Calendar, { shallow: true })
  await flushPromises()
  const page = (calendar.vm as any).$.setupState
  expect(page.panelDates.primary).toEqual(new Date('2026-03-02'))
  expect(page.selectedWorkout?.id).toBe('late')
  expect(page.showWorkoutPreviewModal).toBe(true)
  calendar.unmount()
})

it('identifies an unnamed athlete in both the compliance grid and activity feed', async () => {
  const athlete = { id: 'a', name: null, email: 'rider@example.test' }
  vi.stubGlobal(
    '$fetch',
    vi.fn(async () => ({
      weekDays: [],
      athletes: [{ id: 'a', name: null, fullData: athlete }],
      feed: [
        {
          type: 'workout',
          id: 'w',
          date: '2026-03-08T11:00Z',
          athlete: { id: 'a', name: null },
          link: '/coaching/calendar?athlete=a'
        }
      ]
    }))
  )
  const page = await mountSuspended(Overview, {
    shallow: true,
    global: {
      stubs: {
        UDashboardPanel: { template: '<div><slot name="body" /></div>' },
        CoachingActivityFeed: {
          props: ['feed'],
          template: '<span>{{ feed[0].athlete.name }}</span>'
        },
        CoachingWeeklyCompliance: {
          props: ['athletes'],
          template: '<span>{{ athletes[0].name }}</span>'
        }
      }
    }
  })
  await flushPromises()
  expect(page.text().split(athlete.email)).toHaveLength(3)
  page.unmount()
})
