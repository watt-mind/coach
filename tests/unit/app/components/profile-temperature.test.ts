// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { it, expect, vi } from 'vitest'
import Settings from '../../../../app/components/dashboard/AthleteProfileSettingsModal.vue'
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: Object.assign((key: string) => key, { value: (key: string) => key }) })
}))
mockNuxtImport('useUserStore', () => () => ({ profile: { recentSkinTemp: 0 } }))
const pmc = vi.hoisted(() => ({ data: { value: null as any } }))
mockNuxtImport('useFetch', () => () => ({ data: pmc.data, execute: vi.fn() }))
it('shows a zero temperature deviation in the settings preview', async () => {
  const wrapper = await mountSuspended(Settings, { shallow: true })
  expect((wrapper.vm as any).getFormattedValue('skinTemp')).toBe('0.0°C')
})
it('previews no training load where there is none', async () => {
  const wrapper = await mountSuspended(Settings, { shallow: true })
  const preview = () => ['ctl', 'atl', 'tsb'].map((wrapper.vm as any).getFormattedValue)
  const zeros = { currentCTL: 0, currentATL: 0, currentTSB: 0, lastUpdated: null }
  expect(preview()).toEqual(['?', '?', '?'])
  pmc.data.value = { summary: zeros }
  expect(preview()).toEqual(['?', '?', '?'])
  pmc.data.value = { summary: { ...zeros, lastUpdated: '2026-01-01T00:00:00Z' } }
  expect(preview()).toEqual(['0', '0', '0'])
  pmc.data.value = { summary: { ...zeros, currentCTL: 2, currentATL: 12, currentTSB: -10 } }
  expect(preview()).toEqual(['2', '12', '-10'])
})
