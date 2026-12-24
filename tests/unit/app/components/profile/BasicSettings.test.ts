// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import BasicSettings from '../../../../../app/components/profile/BasicSettings.vue'

vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslate: () => ({ t: (key: string) => key })
}))

const signIn = vi.hoisted(() => vi.fn())
mockNuxtImport('useAuth', () => () => ({ signIn, status: 'authenticated' }))
mockNuxtImport('useFormat', () => () => ({ formatDateUTC: vi.fn(() => '') }))
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))

const base = {
  accounts: [],
  integrations: [],
  dob: null,
  weight: null,
  weightUnits: 'Kilograms',
  height: 175,
  heightUnits: 'ft/in'
}

const mountForm = (modelValue: Record<string, unknown> = base) =>
  mountSuspended(BasicSettings, {
    shallow: true,
    props: { modelValue, email: 'athlete@example.com' }
  })

describe('BasicSettings imperial height', () => {
  it('shows the saved height on mount and remount without emitting', async () => {
    for (let mount = 0; mount < 2; mount++) {
      const form = await mountForm()
      const vm = form.vm as any
      expect([vm.heightFt, vm.heightIn]).toEqual([5, 9])
      expect(vm.localProfile.height).toBe(175)
      expect(form.emitted('update:modelValue')).toBeUndefined()
      form.unmount()
    }
  })

  it('keeps the other field when one is edited', async () => {
    const vm = (await mountForm()).vm as any

    vm.heightIn = 10
    vm.syncHeightFromFtIn()
    expect(vm.localProfile.height).toBe(178) // whole centimetres, as stored

    vm.heightFt = 6
    vm.syncHeightFromFtIn()
    expect(vm.localProfile.height).toBe(208)
  })

  it('follows prop updates and unit changes', async () => {
    const form = await mountForm({ ...base, heightUnits: 'cm' })
    const vm = form.vm as any

    vm.localProfile.heightUnits = 'ft/in'
    vm.handleHeightUnitChange('ft/in')
    expect([vm.heightFt, vm.heightIn]).toEqual([5, 9])

    await form.setProps({ modelValue: { ...base, height: 183 } })
    await nextTick()
    expect([vm.heightFt, vm.heightIn]).toEqual([6, 0])
  })
})

describe('BasicSettings UI language', () => {
  const shown = async (uiLanguage: string) => {
    const vm = (await mountForm({ ...base, uiLanguage, language: 'English' })).vm as any
    return vm.localProfile.uiLanguage
  }

  it('shows the active locale while the preference is the default', async () => {
    // The Tolgee plugin does not install under the test environment
    useNuxtApp().provide('tolgee', { getLanguage: () => 'de' })

    expect(await shown('en')).toBe('de')
    expect(await shown('fr')).toBe('fr')
  })
})

describe('BasicSettings login methods', () => {
  const mountMethods = (accounts: unknown[]) =>
    mountSuspended(BasicSettings, {
      shallow: true,
      props: {
        modelValue: { ...base, accounts, integrations: [{ provider: 'strava' }] },
        email: 'athlete@example.com'
      },
      global: {
        renderStubDefaultSlot: true,
        stubs: {
          UCard: { template: '<div><slot /></div>' },
          UButton: { template: '<button><slot /></button>' }
        }
      }
    })
  const strava = { provider: 'strava', createdAt: '2026-01-01T00:00:00Z' }

  it('offers to link a method again that must be confirmed', async () => {
    const form = await mountMethods([{ ...strava, confirmationRequired: true }])
    expect(form.text()).toContain('basic_login_methods_reconnect')

    const link = form
      .findAll('button')
      .find((button) => button.text() === 'basic_login_methods_link_for_login')
    await link!.trigger('click')
    expect(signIn).toHaveBeenCalledWith('strava', expect.anything())
  })

  it('shows a method as connected once one of its accounts is confirmed', async () => {
    const form = await mountMethods([
      { ...strava, confirmationRequired: true },
      { ...strava, confirmationRequired: false }
    ])
    expect(form.text()).toContain('basic_login_methods_active')
    expect(form.text()).not.toContain('basic_login_methods_reconnect')
  })
})

describe('BasicSettings without an Intervals.icu OAuth app (CW-1195)', () => {
  afterEach(() => {
    useRuntimeConfig().public.intervalsOauthEnabled = true
  })

  it('lists Intervals.icu only when it is already linked', async () => {
    const methodIds = async (accounts: unknown[]) =>
      ((await mountForm({ ...base, accounts })).vm as any).loginMethods.map((m: any) => m.id)
    expect(await methodIds([])).toContain('intervals')

    useRuntimeConfig().public.intervalsOauthEnabled = false
    expect(await methodIds([])).not.toContain('intervals')
    expect(await methodIds([{ provider: 'intervals' }])).toContain('intervals')
  })
})
