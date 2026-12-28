// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import BasicSettings from '../../../app/components/profile/BasicSettings.vue'
import SettingsPage from '../../../app/pages/profile/settings.vue'

vi.mock('@tolgee/vue', () => ({
  // The page calls t.value(key); templates call t(key).
  useTranslate: () => ({ t: Object.assign((key: string) => key, { value: (key: string) => key }) })
}))

mockNuxtImport('useAuth', () => () => ({
  getSession: vi.fn(async () => null),
  signIn: vi.fn(),
  status: { value: 'authenticated' },
  data: { value: { user: { timezone: 'UTC' } } }
}))
mockNuxtImport('useFormat', () => () => ({ formatDateUTC: vi.fn(() => '') }))
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))

const LB = 0.45359237
const stored = { weight: 70, weightUnits: 'Pounds', accounts: [], integrations: [] }
const patched: any[] = []

mockNuxtImport('useFetch', () => async (url: string) => ({
  data: {
    value:
      url === '/api/profile' ? { profile: { ...stored } } : url === '/api/availability' ? [] : {}
  },
  refresh: vi.fn()
}))

vi.stubGlobal('$fetch', async (url: string, options: any = {}) => {
  if (url === '/api/profile' && options.method === 'PATCH') {
    patched.push(options.body)
    if (options.body.weight) stored.weight = Math.round(options.body.weight * LB * 100) / 100
    return { success: true, profile: { ...stored } }
  }
  return { profile: { ...stored } }
})

const mountForm = (modelValue: any) =>
  mountSuspended(BasicSettings, { shallow: true, props: { modelValue, email: 'a@example.com' } })

describe('pounds weight across Basic Settings save and remount', () => {
  it('keeps page state in kg and converts for display exactly once', async () => {
    const page = await mountSuspended(SettingsPage, {
      global: {
        stubs: {
          UDashboardPanel: { template: '<div><slot name="body" /></div>' },
          ProfileBasicSettings: true,
          ProfileMissingProfileFieldsGuide: true,
          SettingsAvailabilitySettings: true,
          UModal: true
        }
      }
    })
    const basic = () => page.findComponent(BasicSettings)
    const pageProfile = () => basic().props('modelValue')

    for (let cycle = 0; cycle < 3; cycle++) {
      // A fresh form is what returning to the Basic tab mounts.
      // The useFetch stub is not reactive, so the page does not learn the unit until a save.
      const form = await mountForm({ ...pageProfile(), weightUnits: 'Pounds' })
      const vm = form.vm as any
      if (cycle === 0) vm.localProfile.weight = 154
      expect(vm.localProfile.weight).toBe(154)

      vm.saveProfile()
      basic().vm.$emit('update:modelValue', form.emitted('update:modelValue')![0]![0])
      await flushPromises()
      await vi.waitFor(() => expect(patched).toHaveLength(cycle + 1))
      await flushPromises()

      // Only the edit is sent; an untouched weight is left alone.
      expect(patched[cycle]).toEqual(cycle === 0 ? { weight: 154, weightUnits: 'Pounds' } : {})
      expect(pageProfile().weight).toBe(69.85)
    }
  }, 120_000)

  it('returns the same number after switching units and back', async () => {
    const form = await mountForm({ ...stored, weight: 69.85, weightUnits: 'Pounds' })
    const vm = form.vm as any

    for (const [units, shown] of [
      ['Kilograms', 69.9],
      ['Pounds', 154],
      ['Kilograms', 69.9]
    ] as const) {
      vm.localProfile.weightUnits = units
      await nextTick()
      expect(vm.localProfile.weight).toBe(shown)
    }

    vm.localProfile.weight = 70
    vm.localProfile.weightUnits = 'Pounds'
    await nextTick()
    expect(vm.localProfile.weight).toBe(154.3)
  })

  it('saves a corrected weight whose number in pounds equals the old one in kilograms', async () => {
    const form = await mountForm({ ...stored, weight: 154.3, weightUnits: 'Kilograms' })
    const vm = form.vm as any

    vm.localProfile.weight = 70
    vm.localProfile.weightUnits = 'Pounds'
    await nextTick()
    vm.saveProfile()

    expect(form.emitted('update:modelValue')).toEqual([[{ weight: 154.3, weightUnits: 'Pounds' }]])
  })

  it('names an impossible weight, height and empty name, and saves once they are right', async () => {
    const form = await mountForm({ ...stored, name: 'Ana', height: 178, heightUnits: 'cm' })
    const vm = form.vm as any

    Object.assign(vm.localProfile, { name: '  ', weight: 1540, height: 17 })
    vm.saveProfile()
    expect(Object.keys(vm.errors)).toEqual(['name', 'weight', 'height'])
    expect(form.emitted('update:modelValue')).toBeUndefined()

    Object.assign(vm.localProfile, { name: ' Bea ', weight: 160, height: 179 })
    expect(vm.errors).toEqual({})
    vm.saveProfile()
    expect(form.emitted('update:modelValue')).toEqual([
      [expect.objectContaining({ name: 'Bea', weight: 160, height: 179 })]
    ])
  })

  it('saves the rest beside an old impossible weight', async () => {
    const form = await mountForm({ ...stored, name: null, weight: 635, weightUnits: 'Kilograms' })
    const vm = form.vm as any

    vm.localProfile.city = 'Porto'
    vm.saveProfile()
    expect(form.emitted('update:modelValue')).toEqual([[{ city: 'Porto' }]])
  })

  it('sends a field set back after a save whose answer was lost (CW-1527)', async () => {
    const form = await mountForm({ ...stored, city: 'Porto' })
    const vm = form.vm as any

    vm.saveProfile()
    await form.setProps({ unconfirmed: ['city'] })
    vm.saveProfile()
    expect(form.emitted('update:modelValue')).toEqual([[{}], [{ city: 'Porto' }]])
  })

  it('shows and sends the unconfirmed values in a form opened again', async () => {
    // The page still holds what the server had before the save
    const form = await mountSuspended(BasicSettings, {
      shallow: true,
      props: {
        modelValue: { ...stored, height: 180, city: 'Porto' },
        email: 'a@example.com',
        unconfirmed: ['height', 'heightUnits'],
        unconfirmedValues: { height: 182, heightUnits: 'cm' }
      }
    })
    const vm = form.vm as any
    expect(vm.localProfile.height).toBe(182)

    vm.localProfile.city = 'Lisbon'
    vm.saveProfile()
    expect(form.emitted('update:modelValue')).toEqual([
      [{ height: 182, heightUnits: 'cm', city: 'Lisbon' }]
    ])
  })

  it('keeps what is typed when another unconfirmed value is confirmed', async () => {
    const form = await mountSuspended(BasicSettings, {
      shallow: true,
      props: {
        modelValue: { ...stored, city: 'Porto' },
        email: 'a@example.com',
        unconfirmed: ['city', 'weight'],
        unconfirmedValues: { city: 'Lisbon', weight: 150 }
      }
    })
    const vm = form.vm as any
    vm.localProfile.city = 'Madrid'
    await form.setProps({ unconfirmed: ['city'], unconfirmedValues: { city: 'Lisbon' } })
    expect(vm.localProfile.city).toBe('Madrid')
    await form.setProps({ unconfirmedValues: { city: 'Faro' } })
    expect(vm.localProfile.city).toBe('Faro')
  })

  it('converts incoming props once, including unit changes and null', async () => {
    const form = await mountForm({ ...stored, weight: 69.85, weightUnits: 'Kilograms' })
    const vm = form.vm as any

    await form.setProps({ modelValue: { ...stored, weight: 69.85, weightUnits: 'Pounds' } })
    await nextTick()
    expect(vm.localProfile.weight).toBe(154)

    // The athlete switching units in the form still converts the shown value.
    vm.localProfile.weightUnits = 'Kilograms'
    await nextTick()
    expect(vm.localProfile.weight).toBe(69.9)

    await form.setProps({ modelValue: { ...stored, weight: null } })
    await nextTick()
    expect(vm.localProfile.weight).toBeNull()
  })
})
