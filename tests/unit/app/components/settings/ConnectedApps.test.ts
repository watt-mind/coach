// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'

import ConnectedApps from '../../../../../app/components/settings/ConnectedApps.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const { default: settings } = await import('../../../../../app/i18n/en/settings.json')
  const t = (key: string) => (key === 'apps_card_wahoo_desc' ? settings.apps_card_wahoo_desc : key)
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    useTranslate: () => ({ t: Object.assign(t, { value: t }) })
  }
})

const { signIn, navigateToMock } = vi.hoisted(() => ({ signIn: vi.fn(), navigateToMock: vi.fn() }))
mockNuxtImport('useAuth', () => () => ({ signIn, data: { value: null } }))
mockNuxtImport('navigateTo', () => navigateToMock)
mockNuxtImport('useAnalytics', () => () => ({ trackIntegrationConnectStart: vi.fn() }))

const BASE_PROPS = {
  intervalsConnected: false,
  intervalsIngestWorkouts: false,
  whoopConnected: false,
  whoopIngestWorkouts: false,
  ouraConnected: false,
  ouraIngestWorkouts: false,
  withingsConnected: false,
  withingsIngestWorkouts: false,
  yazioConnected: false,
  stravaConnected: false,
  stravaIngestWorkouts: false,
  rouvyConnected: false,
  hevyConnected: false,
  hevyIngestWorkouts: false,
  liftosaurConnected: false,
  liftosaurIngestWorkouts: false,
  polarConnected: false,
  polarIngestWorkouts: false,
  garminConnected: false,
  garminIngestWorkouts: false,
  ultrahumanConnected: true,
  ultrahumanIngestWorkouts: true,
  telegramConnected: false,
  syncingProviders: new Set<string>(),
  integrationSettings: {
    ultrahuman: { ingestWellness: true, autoSync: true, preferredSyncTime: '08:00' }
  },
  wahooConnected: false,
  wahooIngestWorkouts: false
}

const STUBS = {
  UModal: {
    template: '<div><slot name="body" /><slot name="footer" /></div>'
  },
  UFormField: {
    template: '<div><slot /></div>'
  },
  // Mirrors the real USelectMenu contract used here: with `value-key="value"`
  // it emits the scalar option value (e.g. '09:00'), not the option object.
  USelectMenu: {
    name: 'USelectMenu',
    props: ['modelValue', 'items', 'valueKey'],
    emits: ['update:model-value'],
    template: '<div class="select-stub" />'
  },
  USwitch: {
    name: 'USwitch',
    props: ['modelValue', 'label'],
    emits: ['update:model-value'],
    template: '<div class="switch-stub" />'
  },
  UCheckbox: {
    name: 'UCheckbox',
    props: ['modelValue', 'label'],
    emits: ['update:model-value'],
    template: '<div class="checkbox-stub" />'
  },
  UCard: { template: '<div><slot /></div>' },
  UButton: { template: '<button><slot /></button>' },
  UDropdownMenu: { props: ['items'], template: '<div><slot /></div>' },
  UTooltip: { template: '<div><slot /></div>' },
  UIcon: { template: '<span />' }
}

async function mountUltrahumanSettings() {
  const wrapper = await mountSuspended(ConnectedApps, {
    props: { ...BASE_PROPS },
    global: {
      renderStubDefaultSlot: true,
      stubs: STUBS
    }
  })
  await flushPromises()

  // Open the Ultrahuman provider-settings modal (internal state, same as the
  // dropdown "Settings" action which calls openProviderSettings('ultrahuman')).
  ;(wrapper.vm as any).selectedProvider = 'ultrahuman'
  ;(wrapper.vm as any).providerSettingsModalOpen = true
  await nextTick()
  await flushPromises()

  return wrapper
}

describe('ConnectedApps ultrahuman preferred sync time (CW-681)', () => {
  it('persists the scalar select value instead of undefined', async () => {
    const wrapper = await mountUltrahumanSettings()

    const selects = wrapper.findAllComponents({ name: 'USelectMenu' })
    // Several modals render a USelectMenu (advanced-sync day pickers); the
    // provider-settings one is bound to the persisted preferred sync time.
    const select = selects.find((s) => s.props('modelValue') === '08:00')
    expect(select?.exists()).toBe(true)

    // USelectMenu with value-key="value" emits the scalar '09:00'.
    select!.vm.$emit('update:model-value', '09:00')
    await nextTick()

    expect(wrapper.emitted('updateSetting')).toEqual([
      [
        'ultrahuman',
        'settings',
        { ingestWellness: true, autoSync: true, preferredSyncTime: '09:00' }
      ]
    ])
  })

  it('keeps switch boolean behavior intact', async () => {
    const wrapper = await mountUltrahumanSettings()

    const syncSwitch = wrapper.findComponent({ name: 'USwitch' })
    expect(syncSwitch.exists()).toBe(true)
    expect(syncSwitch.props('modelValue')).toBe(true)

    syncSwitch.vm.$emit('update:model-value', false)
    await nextTick()

    expect(wrapper.emitted('updateSetting')).toEqual([
      [
        'ultrahuman',
        'settings',
        { ingestWellness: true, autoSync: false, preferredSyncTime: '08:00' }
      ]
    ])
  })
})

describe('ConnectedApps Intervals.icu connection (CW-1195)', () => {
  afterEach(() => {
    useRuntimeConfig().public.intervalsOauthEnabled = true
  })

  async function intervalsButtons(oauthEnabled: boolean) {
    useRuntimeConfig().public.intervalsOauthEnabled = oauthEnabled
    const wrapper = await mountSuspended(ConnectedApps, {
      props: { ...BASE_PROPS, intervalsConnected: false },
      global: { renderStubDefaultSlot: true, stubs: STUBS }
    })
    const card = wrapper.findAll('h3').find((h) => h.text() === 'Intervals.icu')!
    return card.element.closest('.flex.items-center')!.parentElement!.querySelectorAll('button')
  }

  it('offers sign-in and the API key, or only the API key without an OAuth app', async () => {
    const both = await intervalsButtons(true)
    expect(both).toHaveLength(2)
    both[0]!.click()
    expect(signIn).toHaveBeenCalledWith('intervals', {
      callbackUrl: window.location.href,
      link: true
    })

    signIn.mockClear()
    const [manual, ...others] = await intervalsButtons(false)
    expect(others).toHaveLength(0)
    manual!.click()
    expect(signIn).not.toHaveBeenCalled()
    expect(navigateToMock).toHaveBeenCalledWith('/connect-intervals')
  })
})

it('explains a partial Garmin sync on the connected app', async () => {
  const wrapper = await mountSuspended(ConnectedApps, {
    props: {
      ...BASE_PROPS,
      garminConnected: true,
      garminErrorMessage: 'Garmin shared only some of the requested data.'
    },
    global: {
      mocks: { $t: ({ key }: { key: string }) => key },
      stubs: { ...STUBS, UAlert: { props: ['description'], template: '<p>{{ description }}</p>' } }
    }
  })
  expect(wrapper.text()).toContain('garmin_partial_sync')
})

describe('ConnectedApps while acting as an athlete (CW-1250)', () => {
  afterEach(() => {
    useCoachingStore().actingAsUserId = null
  })

  const mountApps = () =>
    mountSuspended(ConnectedApps, {
      props: { ...BASE_PROPS },
      global: {
        stubs: { ...STUBS, UAlert: { props: ['title'], template: '<p>{{ title }}</p>' } }
      }
    })
  const connectButtons = (wrapper: Awaited<ReturnType<typeof mountApps>>) =>
    wrapper.findAll('button').filter((button) => button.text().startsWith('apps_button_connect'))
  const disconnectItem = (wrapper: Awaited<ReturnType<typeof mountApps>>) =>
    (wrapper.vm as any).ultrahumanActions.flat().find((item: any) => item.color === 'error')

  it('explains why no app can be connected or disconnected', async () => {
    useCoachingStore().actingAsUserId = 'athlete-1'
    const wrapper = await mountApps()

    expect(wrapper.text()).toContain('apps_coaching_mode')
    expect(connectButtons(wrapper)).toHaveLength(14)
    const enabled = connectButtons(wrapper).filter((button) => !('disabled' in button.attributes()))
    expect(enabled.map((button) => button.html())).toEqual([])
    expect(disconnectItem(wrapper).disabled).toBe(true)
  })

  it('leaves both to the athlete', async () => {
    const wrapper = await mountApps()

    expect(wrapper.text()).not.toContain('apps_coaching_mode')
    expect(connectButtons(wrapper)[0]!.attributes('disabled')).toBeUndefined()
    expect(disconnectItem(wrapper).disabled).toBe(false)
  })
})

describe('ConnectedApps after a failed sync', () => {
  it('says so and offers to sync again next to reconnecting', async () => {
    const wrapper = await mountSuspended(ConnectedApps, {
      props: { ...BASE_PROPS, integrations: [{ provider: 'hevy', syncStatus: 'FAILED' }] },
      global: { stubs: STUBS }
    })

    expect(wrapper.text()).toContain('apps_last_sync_failed')
    expect(wrapper.text()).toContain('apps_button_reconnect')
    const hevy = (wrapper.vm as any).serviceGroups
      .flatMap((group: any) => group.services)
      .find((service: any) => service.id === 'hevy')
    const [syncAgain] = hevy.actions.flat()
    expect(syncAgain.label).toBe('apps_button_sync_now')
    syncAgain.onSelect()
    expect(wrapper.emitted('sync')).toEqual([['hevy']])
  })
})

it('describes Wahoo activity imports without promising planned workout sync', async () => {
  const wrapper = await mountSuspended(ConnectedApps, {
    props: { ...BASE_PROPS, wahooConnected: true, wahooIngestWorkouts: true },
    global: { stubs: STUBS }
  })

  expect(wrapper.text()).toMatch(/activities/i)
  expect(wrapper.text()).not.toMatch(/planned workouts/i)
})

describe('ConnectedApps and Fitbit, which Google turned off (CW-1448)', () => {
  const mountApps = (integrations: { provider: string; syncStatus: string }[]) =>
    mountSuspended(ConnectedApps, {
      props: { ...BASE_PROPS, integrations },
      global: { stubs: STUBS }
    })

  it('does not offer it', async () => {
    const wrapper = await mountApps([])
    expect(wrapper.text()).not.toContain('Fitbit')
  })

  it.each(['SUCCESS', 'RATE_LIMITED', 'FAILED'])(
    'explains why it stopped and only offers to disconnect (%s)',
    async (syncStatus) => {
      const wrapper = await mountApps([{ provider: 'fitbit', syncStatus }])
      const card = wrapper.findAll('div').findLast((div) => {
        const text = div.text()
        return text.startsWith('Fitbit') && text.includes('apps_disconnect')
      })!

      expect(card.text()).toContain('apps_fitbit_ended')
      expect(card.findAll('button').map((button) => button.text())).toEqual(['apps_disconnect'])
      await card.get('button').trigger('click')
      expect(wrapper.emitted('disconnect')).toEqual([['fitbit']])
    }
  )
})
