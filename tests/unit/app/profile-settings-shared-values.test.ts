// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { ref } from 'vue'
import MeasurementsSettings from '../../../app/components/profile/MeasurementsSettings.vue'
import NutritionSettings from '../../../app/components/profile/NutritionSettings.vue'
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

const general = { id: 'default', name: 'Default', isDefault: true, types: [], maxHr: 180 }
mockNuxtImport('useFetch', () => async (url: string) => ({
  data: ref(
    url === '/api/profile'
      ? { profile: { maxHr: 180, nutritionTrackingEnabled: false, sportSettings: [general] } }
      : url === '/api/availability'
        ? []
        : {}
  ),
  refresh: vi.fn()
}))
vi.stubGlobal('$fetch', async (_url: string, options: any = {}) =>
  options.method === 'PATCH'
    ? { profile: { maxHr: 190, sportSettings: [{ ...general, maxHr: 190 }] } }
    : {}
)

async function openTab(tab: string) {
  const page = await mountSuspended(SettingsPage, {
    global: {
      stubs: {
        UDashboardPanel: { template: '<div><slot name="body" /></div>' },
        ProfileMeasurementsSettings: true,
        ProfileSportSettings: true,
        ProfileNutritionSettings: true,
        ProfileBasicSettings: true,
        ProfileMissingProfileFieldsGuide: true,
        SettingsAvailabilitySettings: true,
        UModal: true
      }
    }
  })
  const navigated = new Promise<void>((resolve) => useRouter().afterEach(() => resolve()))
  ;(page.vm as any).setActiveTab(tab)
  await navigated
  await flushPromises()
  return page
}

it('starts a new sport with the thresholds just saved', async () => {
  const page = await openTab('sports')
  const child = page.findComponent(SportSettings)
  child.vm.$emit('update:settings', [{ ...general, maxHr: 190 }])
  await flushPromises()
  expect((child.props('profile') as any).maxHr).toBe(190)
}, 120_000)

it('shows the nutrition pages as soon as tracking is turned on', async () => {
  const page = await openTab('nutrition')
  const store = useUserStore()
  store.user = { nutritionTrackingEnabled: false } as any
  store.profile = { nutritionTrackingEnabled: false }
  page.findComponent(NutritionSettings).vm.$emit('saved', true)
  await flushPromises()
  expect(store.user!.nutritionTrackingEnabled).toBe(true)
  expect(store.profile.nutritionTrackingEnabled).toBe(true)
}, 120_000)

it('updates the effective weight without replacing an unfinished profile edit', async () => {
  const page = await openTab('measurements')
  const vm = page.vm as any
  vm.profile.city = 'Draft'
  vm.profileData.profile.effectiveWeight = 72
  page.findComponent(MeasurementsSettings).vm.$emit('changed')
  await flushPromises()
  expect(vm.profile.effectiveWeight).toBe(72)
  expect(vm.profile.city).toBe('Draft')
}, 120000)

it('gives up an unconfirmed value once the server has another one', async () => {
  const page = await openTab('nutrition')
  const vm = page.vm as any
  Object.assign(vm.profile, { city: 'Lisbon', name: 'Ann', weight: 70, weightUnits: 'Kilograms' })
  vm.unconfirmedProfile = { city: 'Porto', name: 'Anna', weight: 150, weightUnits: 'Pounds' }
  vm.applyServerProfile({
    profile: { city: 'Madrid', name: 'Ann', weight: 71, weightUnits: 'Kilograms' }
  })
  // The name can still be on its way: the server holds what it had before the save
  expect(vm.unconfirmedProfile).toEqual({ name: 'Anna' })
}, 120_000)
