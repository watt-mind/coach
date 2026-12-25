// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import SportSettings from '../../../app/components/profile/SportSettings.vue'
import SettingsPage from '../../../app/pages/profile/settings.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: Object.assign((key: string) => key, { value: (key: string) => key }) })
}))

mockNuxtImport('useAuth', () => () => ({
  status: { value: 'authenticated' },
  getSession: vi.fn(async () => null),
  refresh: vi.fn(async () => null),
  data: { value: { user: { timezone: 'UTC' } } }
}))
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))

const fallback = { id: 'default', name: 'Default', isDefault: true, types: [] }
const run = { id: 'run', name: 'Run', types: ['Run'] }

mockNuxtImport('useFetch', () => async (url: string) => ({
  data: ref(
    url === '/api/profile'
      ? { profile: { sportSettings: [fallback, run] } }
      : url === '/api/availability'
        ? []
        : {}
  ),
  refresh: vi.fn()
}))

const patched: any[] = []
vi.stubGlobal('$fetch', async (_url: string, options: any = {}) => {
  if (options.method === 'PATCH') patched.push(options.body)
  return { profile: { sportSettings: options.body?.sportSettings } }
})

describe('sport profile deletion payload', () => {
  it('names the removed profile once, and only when one was removed', async () => {
    const page = await mountSuspended(SettingsPage, {
      global: {
        stubs: {
          UDashboardPanel: { template: '<div><slot name="body" /></div>' },
          ProfileSportSettings: true,
          ProfileBasicSettings: true,
          ProfileMissingProfileFieldsGuide: true,
          SettingsAvailabilitySettings: true,
          UModal: true
        }
      }
    })
    // Opening the tab also starts a navigation. Let it finish, or it can outlive
    // the test's browser window and fail the whole run.
    const navigated = new Promise<void>((resolve) => useRouter().afterEach(() => resolve()))
    ;(page.vm as any).setActiveTab('sports')
    await navigated
    await flushPromises()
    const child = page.findComponent(SportSettings)

    child.vm.$emit('update:settings', [fallback], 'run')
    await flushPromises()
    child.vm.$emit('update:settings', [fallback])
    await flushPromises()

    // Unchanged profiles are not sent: they may be out of date here (CW-1346).
    expect(patched).toEqual([
      { sportSettings: [], deletedSportSettingIds: ['run'] },
      { sportSettings: [], deletedSportSettingIds: [] }
    ])

    patched.length = 0
    const added = { name: 'Swim', types: ['Swim'], externalId: 'manual_1', source: 'manual' }
    child.vm.$emit('update:settings', [{ ...fallback, name: 'All' }, added])
    await flushPromises()

    expect(patched[0].sportSettings).toEqual([{ id: 'default', name: 'All' }, added])
  }, 120_000)
})
