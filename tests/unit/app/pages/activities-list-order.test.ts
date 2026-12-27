// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ActivitiesPage from '../../../../app/pages/activities.vue'

mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => {
    const translate = (key: string) => key
    return { t: computed(() => translate) }
  },
  useTolgee: () => computed(() => ({ getLanguage: () => 'en' }))
}))

const session = ref<any>(null)
mockNuxtImport('useAuth', () => () => ({
  data: session,
  status: ref('authenticated'),
  getSession: async () => session.value
}))

afterEach(() => {
  vi.unstubAllGlobals()
  clearNuxtData()
  session.value = null
})

async function listedIds(activities: any[]) {
  vi.stubGlobal(
    '$fetch',
    vi.fn((url: string) =>
      Promise.resolve(String(url).includes('/api/calendar') ? { activities } : [])
    )
  )
  const wrapper = await mountSuspended(ActivitiesPage, { shallow: true })
  ;(wrapper.vm as any).currentDate = new Date('2026-12-10')
  await flushPromises()
  return (wrapper.vm as any).sortedActivities.map((a: any) => a.id)
}

describe('activity list order', () => {
  it('puts a goal and an untimed workout on their local day', async () => {
    session.value = { user: { timezone: 'America/Los_Angeles' } }
    const ids = await listedIds([
      // 9 December, 20:00 in Los Angeles
      { id: 'evening', source: 'completed', type: 'Ride', date: '2026-12-10T04:00:00.000Z' },
      { id: 'goal', source: 'goal', type: 'Goal', date: '2026-12-10T00:00:00.000Z' },
      { id: 'untimed', source: 'planned', type: 'Run', date: '2026-12-10T00:00:00.000Z' },
      { id: 'morning', source: 'completed', type: 'Ride', date: '2026-12-10T15:00:00.000Z' }
    ])

    expect(ids).toEqual(['morning', 'goal', 'untimed', 'evening'])
  })

  it('lists only the chosen month, although the answer has whole weeks', async () => {
    const ids = await listedIds([
      { id: 'november', source: 'planned', type: 'Run', date: '2026-11-30T00:00:00.000Z' },
      {
        id: 'note',
        source: 'note',
        type: 'Note',
        date: '2026-11-29T00:00:00.000Z',
        endDate: '2026-12-02T00:00:00.000Z'
      },
      { id: 'last', source: 'planned', type: 'Run', date: '2026-12-31T00:00:00.000Z' },
      { id: 'january', source: 'planned', type: 'Run', date: '2027-01-01T00:00:00.000Z' }
    ])
    expect(ids).toEqual(['last', 'note'])
  })

  it('sorts a planned workout by its scheduled time', async () => {
    // Midday dates, so that the day is the same in the test machine's time zone
    const activities = [
      { id: 'ride', source: 'completed', type: 'Ride', date: '2026-12-10T12:00:00.000Z' },
      {
        id: 'run',
        source: 'planned',
        type: 'Run',
        date: '2026-12-10T00:00:00.000Z',
        startTime: '23:00'
      }
    ]
    expect(await listedIds(activities)).toEqual(['run', 'ride'])
  })
})

it('opens and groups the calendar on the coached athlete’s day', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-07-31T12:00:00Z'))
  session.value = { user: { id: 'coach', timezone: 'UTC' } }
  useCoachingStore().actingAsUserId = 'athlete'
  useUserStore().profile = { id: 'athlete', timezone: 'Pacific/Kiritimati' }
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue([]))
  try {
    const wrapper = await mountSuspended(ActivitiesPage, { shallow: true })
    const page = wrapper.vm as any
    expect(page.currentDate.toISOString().slice(0, 10)).toBe('2026-08-01')
    expect(page.isTodayDate(new Date('2026-08-01'))).toBe(true)
    const ride = { source: 'completed', date: '2026-07-31T11:00:00Z' }
    expect(page.formatActivityDateForList(ride)).toContain('Aug 1, 2026')
    expect(
      page.getActivityTimestamp({ source: 'planned', date: '2026-08-01', startTime: '01:00' })
    ).toBe(Date.parse(ride.date))
    wrapper.unmount()
  } finally {
    useCoachingStore().actingAsUserId = null
    useUserStore().profile = null
    vi.useRealTimers()
  }
})

describe('activity list search', () => {
  it('ignores surrounding spaces and how an accent was typed', async () => {
    vi.stubGlobal(
      '$fetch',
      vi.fn((url: string) =>
        Promise.resolve(
          String(url).includes('/api/calendar')
            ? {
                activities: [
                  {
                    id: 'cafe',
                    source: 'completed',
                    type: 'Ride',
                    title: 'Café',
                    date: '2026-12-10T12:00:00.000Z'
                  }
                ]
              }
            : []
        )
      )
    )
    const wrapper = await mountSuspended(ActivitiesPage, { shallow: true })
    const vm = wrapper.vm as any
    vm.currentDate = new Date('2026-12-10')
    await flushPromises()

    vm.tableSearch = ' Cafe\u0301 '

    expect(vm.sortedActivities.map((a: any) => a.id)).toEqual(['cafe'])
  })
})
