// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import NutritionSettings from '../../../../../app/components/profile/NutritionSettings.vue'

// Templates call t(key); the script calls t.value(key).
vi.mock('@tolgee/vue', async (importOriginal) => {
  const en: Record<string, any> = (await import('~/i18n/en/profile.json')).default
  const translate = (key: string) => String(en[key] ?? key)
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) })
  }
})

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }))
mockNuxtImport('useToast', () => () => ({ add: toast }))

describe('NutritionSettings save', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    toast.mockReset()
    fetchMock.mockReset().mockResolvedValue({})
    vi.stubGlobal('$fetch', fetchMock)
  })

  const mount = async (profile = {}) =>
    (
      await mountSuspended(NutritionSettings, {
        shallow: true,
        props: { settings: {}, profile }
      })
    ).vm as any

  it.each([0, 99999, ''])('refuses a bottle size of "%s" and says so', async (size) => {
    const vm = await mount()
    vm.localSettings.quickAddVolumes = [size, 500, 750]

    await vm.saveSettings()

    expect(fetchMock).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ description: 'Each bottle size must be between 50 and 2000 ml.' })
    )
  })

  it('names the setting the server refused', async () => {
    fetchMock.mockRejectedValue({
      data: { message: 'Too high', data: [{ path: ['sweatRate'] }] }
    })
    const vm = await mount()

    await vm.saveSettings()

    expect(toast.mock.calls.at(-1)![0].description).toMatch(/Sweat.*: Too high/)
  })

  it('shows and uses the measured weight before the one in the profile', async () => {
    const person = { height: 180, dob: '1990-01-01', sex: 'Male', weightUnits: 'Kilograms' }
    const bmrOf = async (profile: object) => {
      const vm = await mount({ ...person, ...profile })
      vm.calculateBMR()
      return [vm.displayWeight, vm.localSettings.bmr]
    }

    const [weight, bmr] = await bmrOf({ weight: 80, effectiveWeight: 70 })
    expect(weight).toBe(70)
    expect([weight, bmr]).toEqual(await bmrOf({ weight: 70 }))
    expect(bmr).not.toBe((await bmrOf({ weight: 80 }))[1])
  })
})
