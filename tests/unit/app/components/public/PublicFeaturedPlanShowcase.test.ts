// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { describe, expect, it } from 'vitest'
import PublicFeaturedPlanShowcase from '../../../../../app/components/public/PublicFeaturedPlanShowcase.vue'

const plan = (sampleWeeks: any[]) => ({
  id: 'plan-1',
  slug: 'plan-1',
  name: 'Marathon Build',
  lengthWeeks: 12,
  sampleWeeks,
  stats: { activityBreakdown: [], weeklyDurations: [] }
})

const mountWith = (sampleWeeks: any[]) =>
  mountSuspended(PublicFeaturedPlanShowcase, { props: { plans: [plan(sampleWeeks)] } })

describe('PublicFeaturedPlanShowcase', () => {
  it('hides the sample week block when there are no sample weeks', async () => {
    const wrapper = await mountWith([])

    expect(wrapper.text()).toContain('Marathon Build')
    expect(wrapper.text()).toContain('Stats')
    expect(wrapper.text()).not.toContain('Sample Week')
    expect(wrapper.text()).not.toContain('Recovery day')
  })

  it('shows the sample week block when there is one', async () => {
    const wrapper = await mountWith([{ id: 'w1', weekNumber: 1, workouts: [] }])

    expect(wrapper.text()).toContain('Sample Workouts - Week 1')
    expect(wrapper.text()).toContain('Recovery day')
  })
})
