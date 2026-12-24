// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import PublicFeaturedPlanShowcase from '../../../../../app/components/public/PublicFeaturedPlanShowcase.vue'
import en from '../../../../../app/i18n/en/public-coach.json'

vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTolgee: () => ref({ getLanguage: () => 'en' }),
  useTranslate: () => ({
    t: ref((key: keyof typeof en, params?: Record<string, unknown>) =>
      en[key].replace(/\{(\w+)\}/g, (_match, name) => String(params?.[name]))
    )
  })
}))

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
    expect(wrapper.text()).not.toContain('Sample workouts')
    expect(wrapper.text()).not.toContain('Recovery day')
  })

  it('shows the sample week block when there is one', async () => {
    const wrapper = await mountWith([{ id: 'w1', weekNumber: 1, workouts: [] }])

    expect(wrapper.text()).toContain('Sample workouts, week 1')
    expect(wrapper.text()).toContain('Recovery day')
  })
})
