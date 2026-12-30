// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { nextTick, ref } from 'vue'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import BasicSettings from '../../../../../app/components/profile/BasicSettings.vue'

vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslate: () => ({ t: (key: string) => key })
}))

const signIn = vi.hoisted(() => vi.fn())
mockNuxtImport('useAuth', () => () => ({
  signIn,
  getSession: async () => null,
  data: ref(null),
  status: ref('unauthenticated')
}))
mockNuxtImport('useFormat', () => () => ({
  formatDateUTC: vi.fn(() => ''),
  timezone: ref('Pacific/Honolulu')
}))
const addToast = vi.hoisted(() => vi.fn())
mockNuxtImport('useToast', () => () => ({ add: addToast }))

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

  it('does not bring back a cleared height when switching to feet and inches', async () => {
    const form = await mountForm()
    const vm = form.vm as any
    vm.localProfile.heightUnits = 'cm'
    vm.localProfile.height = ''
    vm.localProfile.heightUnits = 'ft/in'
    vm.handleHeightUnitChange('ft/in')
    expect([vm.heightFt, vm.heightIn]).toEqual(['', ''])

    vm.heightFt = 6
    vm.syncHeightFromFtIn()
    vm.saveProfile()
    expect(form.emitted('update:modelValue')?.[0]?.[0]).toMatchObject({ height: 183 })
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
    const tolgee = useNuxtApp().$tolgee as any
    await tolgee.changeLanguage('de')
    onTestFinished(() => tolgee.changeLanguage('en'))

    expect(await shown('en')).toBe('de')
    expect(await shown('fr')).toBe('fr')
  })
})

describe('BasicSettings AI language', () => {
  it('keeps the shown interface language when a default preference gets another one', async () => {
    const tolgee = useNuxtApp().$tolgee as any
    await tolgee.changeLanguage('de')
    onTestFinished(() => tolgee.changeLanguage('en'))

    const form = await mountForm({
      ...base,
      heightUnits: 'cm',
      uiLanguage: 'en',
      language: 'English'
    })
    const vm = form.vm as any
    vm.localProfile.language = 'German'
    vm.saveProfile()

    expect(form.emitted('update:modelValue')).toEqual([[{ language: 'German', uiLanguage: 'de' }]])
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

describe('BasicSettings Apple login (CW-1177)', () => {
  afterEach(() => {
    useRuntimeConfig().public.appleSignInEnabled = false
  })

  it('lists Apple when it is set up or already linked', async () => {
    const methodIds = async (accounts: unknown[]) =>
      ((await mountForm({ ...base, accounts })).vm as any).loginMethods.map((m: any) => m.id)
    useRuntimeConfig().public.appleSignInEnabled = false
    expect(await methodIds([])).not.toContain('apple')
    expect(await methodIds([{ provider: 'apple' }])).toContain('apple')

    useRuntimeConfig().public.appleSignInEnabled = true
    expect(await methodIds([])).toContain('apple')
  })

  it.each([
    ['linked', expect.stringContaining('is linked'), 'success'],
    ['in-use', expect.stringContaining('another Coach Watts account'), 'error'],
    ['acting-as', expect.stringContaining("someone else's account"), 'error'],
    ['failed', expect.stringContaining('was not linked'), 'error']
  ])('shows the result %s once', async (result, description, color) => {
    addToast.mockClear()
    await mountSuspended(BasicSettings, {
      shallow: true,
      route: `/?login_link=${result}&tab=basic`,
      props: { modelValue: base, email: 'athlete@example.com' }
    })
    expect(addToast).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ description, color })
    )
    await vi.waitFor(() => expect(useRouter().currentRoute.value.query).toEqual({ tab: 'basic' }))
  })
})

describe('BasicSettings save', () => {
  const profile = { ...base, weight: 70, weightUnits: 'Pounds', teamVisibility: 'TEAMMATES' }
  const save = (form: Awaited<ReturnType<typeof mountForm>>) => {
    ;(form.vm as any).saveProfile()
    return form.emitted('update:modelValue')!.at(-1)![0]
  }

  it('retries the exact weight after a save fails while the form is reopening', async () => {
    const form = await mountForm({ ...base, weight: 70 })
    const sent = { weight: 160, weightUnits: 'Pounds' }
    await form.setProps({ unconfirmed: Object.keys(sent), unconfirmedValues: sent })
    await nextTick()

    expect((form.vm as any).localProfile.weight).toBe(160)
    expect(save(form)).toEqual(sent)
  })

  it('does not turn a failed unit change into a new weigh-in', async () => {
    const form = await mountForm(profile)
    const sent = { weightUnits: 'Kilograms' }
    await form.setProps({ unconfirmed: Object.keys(sent), unconfirmedValues: sent })
    await nextTick()

    expect((form.vm as any).localProfile.weight).toBe(70)
    expect(save(form)).toEqual(sent)
  })

  it('sends only the fields that were changed', async () => {
    const form = await mountForm(profile)
    ;(form.vm as any).localProfile.city = 'Berlin'

    expect(save(form)).toEqual({ city: 'Berlin' })
  })

  it('keeps the stored weight when only its unit changes, also after a reload', async () => {
    const form = await mountForm(profile)
    ;(form.vm as any).localProfile.weightUnits = 'Kilograms'
    await nextTick()
    expect(save(form)).toEqual({ weightUnits: 'Kilograms' })

    await form.setProps({ modelValue: { ...profile, weightUnits: 'Kilograms' } })
    await nextTick()
    expect(save(form)).toEqual({})

    ;(form.vm as any).localProfile.weight = 71
    expect(save(form)).toEqual({ weight: 71, weightUnits: 'Kilograms' })
  })
})

it('clears imperial height without recording zero centimetres', async () => {
  const form = await mountForm()
  const vm = form.vm as any
  vm.heightFt = ''
  vm.heightIn = ''
  vm.syncHeightFromFtIn()
  vm.saveProfile()
  expect(form.emitted('update:modelValue')?.[0]?.[0]).toMatchObject({ height: null })
})
it('prevents an invalid weight save and explains the field error', async () => {
  const form = await mountForm()
  const vm = form.vm as any
  vm.localProfile.weight = -10
  vm.saveProfile()
  expect(form.emitted('update:modelValue')).toBeUndefined()
  expect(vm.errors.weight).toBeTruthy()
})

describe('BasicSettings effective weight', () => {
  it('dates a weighing by the day it was for the athlete', async () => {
    const source = { source: 'manual', date: '2026-07-11T06:00:00.000Z' }
    const vm = (await mountForm({ ...base, effectiveWeightSource: source })).vm as any

    expect(vm.effectiveWeightDate).toBe('2026-07-10')
  })
})
