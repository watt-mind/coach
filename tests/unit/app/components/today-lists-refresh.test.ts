// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { computed } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import NextUpCard from '../../../../app/components/dashboard/NextUpCard.vue'
import RecentActivityCard from '../../../../app/components/dashboard/RecentActivityCard.vue'

vi.mock('@tolgee/vue', () => {
  const t = (key: string) => key
  ;(t as any).value = t
  return {
    useTranslate: () => ({ t }),
    useTolgee: () => computed(() => ({ getLanguage: () => 'en' }))
  }
})

const global = { renderStubDefaultSlot: true }

describe('lists on Today while an import reloads them', () => {
  it('keeps the next workouts on screen', async () => {
    const workout = { id: 'ride', type: 'Ride', title: 'Long ride', date: '2999-01-01T00:00:00Z' }
    const props = {
      today: '2026-12-26',
      workouts: [workout],
      events: [],
      loading: true,
      error: null
    }
    const wrapper = await mountSuspended(NextUpCard, { shallow: true, global, props })
    expect(wrapper.text()).toContain('Long ride')

    await wrapper.setProps({ workouts: [] })
    expect(wrapper.text()).not.toContain('upcoming_workouts_empty')
  })

  it('keeps the recent activities on screen', async () => {
    useIntegrationStore().integrationStatus = { integrations: [{ provider: 'intervals' }] } as any
    const store = useActivityStore()
    store.loading = true
    store.recentActivity = null
    const wrapper = await mountSuspended(RecentActivityCard, { shallow: true, global })
    expect(wrapper.text()).toContain('recent_activity_loading')

    store.recentActivity = { items: [] } as any
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).not.toContain('recent_activity_loading')
  })
})
