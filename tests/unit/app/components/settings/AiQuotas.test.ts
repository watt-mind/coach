// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { expect, it, vi } from 'vitest'

import AiQuotas from '../../../../../app/components/settings/AiQuotas.vue'

const state = vi.hoisted(() => ({ tier: 'FREE', effectiveTier: 'SUPPORTER', isTrialActive: true }))

mockNuxtImport('usePageData', () => () => {
  const answer = {
    data: ref({
      ...state,
      trialEndsAt: new Date(Date.now() + 86_400_000).toISOString(),
      quotas: []
    }),
    pending: ref(false),
    error: ref(null)
  }
  return Object.assign(Promise.resolve(answer), answer) as any
})
vi.mock('@tolgee/vue', async (importOriginal) => {
  const t = (key: string) => key
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(t, { value: t }) }),
    useTolgee: () => ref({ getLanguage: () => 'en' })
  }
})

it('shows the trial badge as the server reports it, not from the date alone (CW-750)', async () => {
  const trial = await mountSuspended(AiQuotas)
  expect(trial.text()).toContain('quotas_trial_active_badge')
  expect(trial.text()).toContain('quotas_trial_active_title')

  Object.assign(state, { tier: 'PRO', effectiveTier: 'PRO', isTrialActive: false })
  const paid = await mountSuspended(AiQuotas)
  expect(paid.text()).not.toContain('quotas_trial_active')
  expect(paid.text()).not.toContain('quotas_upgrade_title')
})

it.each([
  ['FREE', true],
  ['SUPPORTER', false],
  ['PRO', false]
])('offers an upgrade without a plan and with %s access: %s', async (effectiveTier, offered) => {
  Object.assign(state, { tier: 'FREE', effectiveTier, isTrialActive: false })
  const wrapper = await mountSuspended(AiQuotas)
  expect(wrapper.text().includes('quotas_upgrade_title')).toBe(offered)
  // The limits of a grant or of lifetime access are named by it, too
  expect(wrapper.text()).toContain(`billing_tier_${effectiveTier.toLowerCase()}`)
})
