// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { it, expect, vi } from 'vitest'
import { computed } from 'vue'
import Coach from '../../../../app/components/settings/AiCoachSettings.vue'
import Identity from '../../../../app/components/settings/AiIdentitySettings.vue'
import Automation from '../../../../app/components/settings/AiAutomationSettings.vue'
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))
it.each([
  ['aiPersona', Coach, 'Analytical'],
  ['aiContext', Identity, 'New draft'],
  ['aiAutoAnalyzeReadiness', Automation, true]
] as const)('preserves edits and sends only the edited field %s', async (key, component, value) => {
  const settings = {
    aiContext: 'short',
    aiPersona: 'Supportive',
    aiAutoAnalyzeReadiness: false,
    nickname: 'A'
  }
  const card = await mountSuspended(component as any, {
    shallow: true,
    props: { settings, forceUnlocked: true }
  })
  const vm = card.vm as any
  vm.localSettings[key] = value
  await card.setProps({ settings: { ...settings, nickname: 'B' } })
  expect(vm.localSettings[key]).toBe(value)
  await vm.saveSettings()
  expect(card.emitted('save')?.[0]?.[0]).toEqual({ [key]: value })
})
