// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { computed } from 'vue'
import { expect, it, vi } from 'vitest'
import RecommendationDetailModal from '../../../../app/components/dashboard/RecommendationDetailModal.vue'
import RefineModal from '../../../../app/components/dashboard/DashboardRefineRecommendationModal.vue'

mockNuxtImport('useRecoveryContext', () => () => ({ activeToday: computed(() => []) }))
vi.mock('@tolgee/vue', async (importOriginal) => {
  const t = (key: string) => key
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(t, { value: t }) })
  }
})

const stubs = {
  UModal: { props: ['open'], template: '<div><slot name="body" /><slot name="footer" /></div>' },
  QuotaMeter: true
}

it.each([
  ['COMPLETED', true],
  ['FAILED', false],
  ['PROCESSING', false]
])('offers to accept changes of advice that is %s: %s', async (status, offered) => {
  const recommendation = {
    id: 'advice',
    status,
    confidence: 0.8,
    analysisJson: { suggested_modifications: { new_title: 'Easy ride' } }
  }
  const wrapper = await mountSuspended(RecommendationDetailModal, {
    props: { open: true, recommendation },
    global: { stubs }
  })
  expect(wrapper.text().includes('recommendation_modal_accept')).toBe(offered)
})

it('does not send the feedback of the last time again', async () => {
  const wrapper = await mountSuspended(RefineModal, {
    props: { open: true },
    global: { stubs }
  })
  await wrapper.find('textarea').setValue('My legs are tired')
  await wrapper.setProps({ open: false })
  await wrapper.setProps({ open: true })
  expect(wrapper.find('textarea').element.value).toBe('')
})
