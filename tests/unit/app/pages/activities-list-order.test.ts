// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed } from 'vue'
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

afterEach(() => vi.unstubAllGlobals())

describe('activity list order', () => {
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
    vi.stubGlobal(
      '$fetch',
      vi.fn((url: string) =>
        Promise.resolve(String(url).includes('/api/calendar') ? { activities } : [])
      )
    )

    const wrapper = await mountSuspended(ActivitiesPage, { shallow: true })
    await flushPromises()

    expect((wrapper.vm as any).sortedActivities.map((a: any) => a.id)).toEqual(['run', 'ride'])
  })
})
