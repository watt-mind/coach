// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { computed } from 'vue'
import { expect, it, vi } from 'vitest'
import AiAutomationSettings from '../../../../../app/components/settings/AiAutomationSettings.vue'

vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))

const settings = {
  aiAutoAnalyzeWorkouts: true,
  aiAutoAnalyzeNutrition: true,
  aiAutoAnalyzeReadiness: true,
  aiWeeklySummaryEnabled: true,
  aiProactivityEnabled: true,
  aiRequireToolApproval: true
} as any

const states = (wrapper: any) =>
  wrapper.findAll('[role="switch"]').map((el: any) => el.attributes('aria-checked'))

it('shows locked switches as off and keeps what was stored', async () => {
  useUserStore().user = { entitlements: { tier: 'FREE' } } as any
  const wrapper = await mountSuspended(AiAutomationSettings, { props: { settings } })
  expect(states(wrapper)).toEqual(['false', 'false', 'false', 'false', 'false', 'true'])

  const buttons = wrapper.findAll('button')
  await buttons[buttons.length - 1]!.trigger('click')
  // Only changed switches are sent, so the stored ones stay
  expect(wrapper.emitted('save')?.[0]?.[0]).toEqual({})
})

it('shows the stored values once they are unlocked', async () => {
  const wrapper = await mountSuspended(AiAutomationSettings, {
    props: { settings, forceUnlocked: true }
  })
  expect(states(wrapper)).toEqual(Array(6).fill('true'))
})
