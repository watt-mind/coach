// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { expect, it, vi } from 'vitest'
import SettingsPage from '../../../../app/pages/profile/settings.vue'
import BasicSettings from '../../../../app/components/profile/BasicSettings.vue'

vi.mock('@tolgee/vue', () => import('../../mocks/tolgee-en'))
mockNuxtImport('useAuth', () => () => ({
  data: ref({ user: { email: 'coach@example.test' } }),
  getSession: vi.fn()
}))
mockNuxtImport('useFetch', () => async (url: string) => ({
  data: ref(
    url === '/api/profile' ? { profile: { name: 'Rowan', email: 'rowan@example.test' } } : undefined
  ),
  refresh: vi.fn()
}))

it('shows the email of the profile being edited when a coach views an athlete', async () => {
  const page = await mountSuspended(SettingsPage, {
    shallow: true,
    global: { stubs: { UDashboardPanel: { template: '<div><slot name="body" /></div>' } } }
  })
  const form = page.getComponent(BasicSettings)
  expect(form.props('modelValue').name).toBe('Rowan')
  expect(form.props('email')).toBe('rowan@example.test')
})
