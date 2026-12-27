// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { it, expect, vi } from 'vitest'
import Settings from '../../../../app/components/dashboard/AthleteProfileSettingsModal.vue'
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: Object.assign((key: string) => key, { value: (key: string) => key }) })
}))
mockNuxtImport('useUserStore', () => () => ({ profile: { recentSkinTemp: 0 } }))
mockNuxtImport('useFetch', () => () => ({ data: { value: null }, execute: vi.fn() }))
it('shows a zero temperature deviation in the settings preview', async () => {
  const wrapper = await mountSuspended(Settings, { shallow: true })
  expect((wrapper.vm as any).getFormattedValue('skinTemp')).toBe('0.0°C')
})
