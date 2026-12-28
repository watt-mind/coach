// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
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

  it('sends only what was changed, so that nothing saved elsewhere is undone', async () => {
    const wrapper = await mountSuspended(NutritionSettings, {
      shallow: true,
      props: {
        settings: {
          bmr: null,
          goalProfile: 'LOSE',
          targetAdjustmentPercent: -15,
          foodAllergies: [],
          quickAddVolumes: [250, 500, 750]
        },
        profile: {}
      }
    })
    const vm = wrapper.vm as any
    vm.localSettings.quickAddVolumes[0] = 300

    await vm.saveSettings()
    expect(fetchMock.mock.calls[0]![1].body.quickAddVolumes).toEqual([300, 500, 750])
    expect(fetchMock.mock.calls[0]![1].body).not.toHaveProperty('foodAllergies')
    expect(fetchMock.mock.calls[0]![1].body).not.toHaveProperty('bmr')
    expect(fetchMock.mock.calls[0]![1].body).not.toHaveProperty('goalProfile')

    vm.localSettings.targetAdjustmentPercent = -20
    await vm.saveSettings()
    expect(fetchMock.mock.calls[1]![1].body).toMatchObject({
      goalProfile: 'LOSE',
      targetAdjustmentPercent: -20
    })
    expect(fetchMock.mock.calls[1]![1].body).not.toHaveProperty('quickAddVolumes')
  })

  it('sends a setting again after a save whose answer was lost (CW-1525)', async () => {
    const wrapper = await mountSuspended(NutritionSettings, {
      shallow: true,
      props: { settings: { foodAllergies: ['PEANUTS'] }, profile: {} }
    })
    const vm = wrapper.vm as any

    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    vm.localSettings.foodAllergies = []
    await vm.saveSettings()
    vm.localSettings.foodAllergies = ['PEANUTS']
    await vm.saveSettings()
    expect(fetchMock.mock.calls[1]![1].body.foodAllergies).toEqual(['PEANUTS'])

    await vm.saveSettings()
    expect(fetchMock.mock.calls[2]![1].body).not.toHaveProperty('foodAllergies')
  })

  it('keeps a value set back when the server shows the one of the lost save (CW-1525)', async () => {
    const wrapper = await mountSuspended(NutritionSettings, {
      shallow: true,
      props: { settings: { bmr: 1600 }, profile: {} }
    })
    const vm = wrapper.vm as any
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    vm.localSettings.bmr = 1800
    await vm.saveSettings()
    vm.localSettings.bmr = 1600
    await wrapper.setProps({ settings: { bmr: 1800 } })
    expect(vm.localSettings.bmr).toBe(1600)
    await vm.saveSettings()
    expect(fetchMock.mock.calls[1]![1].body.bmr).toBe(1600)
  })

  it('keeps what the athlete changed while the save was under way', async () => {
    const vm = await mount()
    let answer: (value: unknown) => void = () => {}
    fetchMock.mockReturnValue(new Promise((resolve) => (answer = resolve)))

    const saving = vm.saveSettings()
    vm.localSettings.mealPattern[0].time = '09:30'
    const stored = JSON.parse(JSON.stringify(fetchMock.mock.calls[0]![1].body))
    answer({ settings: { ...stored, sweatRate: 1.1 } })
    await saving

    expect(vm.localSettings.mealPattern[0].time).toBe('09:30')
    expect(vm.localSettings.sweatRate).toBe(1.1)
  })

  it('keeps a newer edit when the page hands the saved settings back', async () => {
    const wrapper = await mountSuspended(NutritionSettings, {
      shallow: true,
      props: { settings: { sweatRate: 0.8, sodiumTarget: 750 }, profile: {} }
    })
    const vm = wrapper.vm as any
    vm.localSettings.sweatRate = 1.4

    await wrapper.setProps({ settings: { sweatRate: 0.8, sodiumTarget: 900 } })

    expect(vm.localSettings.sweatRate).toBe(1.4)
    expect(vm.localSettings.sodiumTarget).toBe(900)
  })

  it('leaves the settings of the page alone while a meal is edited', async () => {
    const settings = { bmr: 1600, mealPattern: [{ name: 'Breakfast', time: '07:00' }] }
    const wrapper = await mountSuspended(NutritionSettings, {
      shallow: true,
      props: { settings, profile: {} }
    })
    const vm = wrapper.vm as any
    vm.localSettings.bmr = 1800
    vm.localSettings.mealPattern[0].time = '08:00'
    await nextTick()

    expect(settings.mealPattern[0]!.time).toBe('07:00')
    expect(vm.localSettings.bmr).toBe(1800)
  })

  it('asks for at least one meal', async () => {
    const vm = await mount()
    vm.localSettings.mealPattern = []

    await vm.saveSettings()

    expect(fetchMock).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ description: 'Add at least one meal.' })
    )
  })

  it('saves other changes while the stored meal list is empty', async () => {
    const wrapper = await mountSuspended(NutritionSettings, {
      shallow: true,
      props: { settings: { mealPattern: [], nutritionTrackingEnabled: true }, profile: {} }
    })
    const vm = wrapper.vm as any
    vm.localSettings.nutritionTrackingEnabled = false

    await vm.saveSettings()

    const { body } = fetchMock.mock.calls[0]![1]
    expect(body.nutritionTrackingEnabled).toBe(false)
    expect(body.mealPattern).toBeUndefined()
  })

  it('keeps the calorie adjustment that comes with a goal from the server', async () => {
    const wrapper = await mountSuspended(NutritionSettings, {
      shallow: true,
      props: { settings: { goalProfile: 'MAINTAIN', targetAdjustmentPercent: 0 }, profile: {} }
    })
    const vm = wrapper.vm as any
    await wrapper.setProps({ settings: { goalProfile: 'LOSE', targetAdjustmentPercent: -20 } })
    expect(vm.localSettings.targetAdjustmentPercent).toBe(-20)

    vm.localSettings.goalProfile = 'GAIN'
    await wrapper.vm.$nextTick()
    expect(vm.localSettings.targetAdjustmentPercent).toBe(10)
  })

  it('says that the plans were not recalculated and tries again without other changes', async () => {
    fetchMock.mockResolvedValueOnce({
      settings: { currentCarbMax: 60, ultimateCarbGoal: 90 },
      recalculationFailed: true
    })
    const vm = await mount()

    await vm.saveSettings()

    expect(toast.mock.calls.at(-1)![0].color).toBe('warning')

    // Another tab saved newer settings in the meantime
    fetchMock.mockResolvedValueOnce({ settings: { currentCarbMax: 80, ultimateCarbGoal: 100 } })
    await vm.retryRecalculation()

    expect(fetchMock.mock.calls.at(-1)![1].body).toEqual({ recalculateOnly: true })
    expect(vm.localSettings.currentCarbMax).toBe(80)
    expect(vm.recalculationFailed).toBe(false)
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
