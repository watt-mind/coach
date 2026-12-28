// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useUserStore } from '../../../../app/stores/user'
import FitnessWellnessEditModal from '../../../../app/components/fitness/FitnessWellnessEditModal.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

// Stored seconds that do not match the rounded hours, and readiness as a device writes it
const stored = {
  id: 'wellness-1',
  date: '2026-03-08T00:00:00.000Z',
  hrv: 45,
  sleepHours: 7.4,
  sleepSecs: 26700,
  readiness: 9,
  weight: 70.123,
  lastSource: 'oura'
}

async function open(wellness: Record<string, unknown> = stored) {
  const fetchMock = vi.fn().mockResolvedValue({ success: true })
  vi.stubGlobal('$fetch', fetchMock)
  const wrapper = await mountSuspended(FitnessWellnessEditModal, {
    props: { open: true, wellness },
    global: {
      stubs: { UModal: { template: '<div><slot name="body" /><slot name="footer" /></div>' } }
    }
  })
  const save = async () => {
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    return fetchMock.mock.calls[0]![1].body
  }
  return { wrapper, save, fetchMock }
}

describe('FitnessWellnessEditModal', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('reads grouped English hydration volume without changing prefilled fields', async () => {
    const { wrapper, save } = await open()
    await wrapper.get('input[name="hydrationVolume"]').setValue('1,500')
    expect(await save()).toEqual({ hydrationVolume: 1500 })
  })

  it('sends only what the athlete changed', async () => {
    const { wrapper, save } = await open()

    await wrapper.find('textarea').setValue('Felt fine')

    expect(await save()).toEqual({ comments: 'Felt fine' })
  })

  it.each([
    ['weight', '610'],
    ['sleepHours', '78'],
    ['systolic', '70'],
    ['mood', '11']
  ])('marks an impossible %s and sends nothing', async (field, value) => {
    const { wrapper, fetchMock } = await open({ ...stored, diastolic: 80 })

    await wrapper.find(`input[name="${field}"]`).setValue(value)
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    await vi.waitFor(() => expect(wrapper.text()).toContain('wellness_edit_error_'))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('saves the rest when old values are impossible', async () => {
    const { wrapper, save } = await open({ ...stored, weight: 610, systolic: 80, diastolic: 120 })

    await wrapper.find('textarea').setValue('Felt fine')

    expect(await save()).toEqual({ comments: 'Felt fine' })
  })

  it('keeps unsaved edits when the same record is loaded again', async () => {
    const { wrapper, save } = await open()
    await wrapper.find('textarea').setValue('Felt fine')

    await wrapper.setProps({ wellness: { ...stored, hrv: 52 } })

    expect((wrapper.find('textarea').element as HTMLTextAreaElement).value).toBe('Felt fine')
    expect(await save()).toEqual({ comments: 'Felt fine' })
  })

  it('shows readiness as a percentage and sends a cleared field', async () => {
    const { wrapper, save } = await open()
    const inputs = wrapper.findAll('input').map((i) => i.element as HTMLInputElement)
    expect(inputs.map((i) => i.value)).toContain('90')
    const hrv = wrapper
      .findAll('input')
      .find((i) => (i.element as HTMLInputElement).value === '45')!

    await hrv.setValue('')

    expect(await save()).toEqual({ hrv: null })
  })

  it('shows a low readiness that was entered here as it was entered', async () => {
    const { wrapper } = await open({
      ...stored,
      readiness: 8,
      lastSource: 'manual_edit',
      history: [{ source: 'manual_edit', changes: { readiness: { old: null, new: 8 } } }]
    })
    const shown = wrapper.findAll('input').map((i) => (i.element as HTMLInputElement).value)
    expect(shown).toContain('8')
    expect(shown).not.toContain('80')
  })

  it('shows a low HRV4Training readiness as it is', async () => {
    const { wrapper } = await open({
      ...stored,
      readiness: 7,
      lastSource: 'intervals',
      readinessScale: 'HRV4TRAINING'
    })
    const shown = wrapper.findAll('input').map((i) => (i.element as HTMLInputElement).value)
    expect(shown).toContain('7')
    expect(shown).not.toContain('70')
  })

  describe('for an athlete with pounds and inches', () => {
    beforeEach(() => {
      useUserStore().profile = { weightUnits: 'Pounds', heightUnits: 'ft/in' } as any
    })
    afterEach(() => {
      useUserStore().profile = null
    })
    const weight = (wrapper: any) => wrapper.find('input[name="weight"]')

    it('shows the weight in pounds and saves it in kilograms', async () => {
      const { wrapper, save } = await open()
      expect(weight(wrapper).element.value).toBe('154.6')

      await weight(wrapper).setValue('132')

      expect(await save()).toEqual({ weight: 59.87 })
    })

    it('converts a typed weight when the unit is known only later', async () => {
      const { profile } = useUserStore()
      useUserStore().profile = null
      const { wrapper, save } = await open()
      await weight(wrapper).setValue('60')

      useUserStore().profile = profile
      await flushPromises()

      expect(weight(wrapper).element.value).toBe('132.3')
      expect((await save()).weight).toBeCloseTo(60, 1)
    })

    it('does not rewrite a weight that was not changed', async () => {
      const { wrapper, save } = await open()
      await wrapper.find('textarea').setValue('Felt fine')
      expect(await save()).toEqual({ comments: 'Felt fine' })
    })
  })

  it.each([
    [0.5, '0.9', '1.8', 1],
    [32, '89.6', '91.4', 33],
    [null, '', '91.4', 33],
    [null, '', '59', 15],
    [32, '89.6', '0.9', 0.5],
    [0.5, '0.9', '91.4', 33],
    [32, '89.6', '-0.9', -0.5]
  ] as const)(
    'edits a skin reading of %s °C in Fahrenheit',
    async (skinTemp, shown, typed, expected) => {
      const store = useUserStore()
      store.profile = { temperatureUnits: 'Fahrenheit' } as any
      try {
        const { wrapper, save } = await open({ ...stored, skinTemp })
        const input = wrapper.get<HTMLInputElement>('input[name="skinTemp"]')
        expect(input.element.value).toBe(shown)
        expect(wrapper.text()).toContain('°F')
        await input.setValue(typed)
        expect(await save()).toEqual({ skinTemp: expected })
      } finally {
        store.profile = null
      }
    }
  )
  it('shows calculated load with one decimal', async () => {
    const { wrapper } = await open({ ...stored, ctl: 41.23456789012345 })
    const shown = wrapper.findAll('input').map((i) => (i.element as HTMLInputElement).value)
    expect(shown).toContain('41.2')
  })
  it.each([
    ['-28', null],
    ['27', null],
    ['58.9', null],
    ['150', null],
    // As a change, 57.6 °F would convert to the previous reading of 32 °C.
    ['57.6', 32]
  ] as const)('rejects %s °F outside the change and reading ranges', async (value, skinTemp) => {
    const store = useUserStore()
    store.profile = { temperatureUnits: 'Fahrenheit' } as any
    try {
      const { wrapper, fetchMock } = await open({ ...stored, skinTemp })
      await wrapper.get('input[name="skinTemp"]').setValue(value)
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      await vi.waitFor(() => expect(wrapper.text()).toContain('wellness_edit_error_'))
      expect(fetchMock).not.toHaveBeenCalled()
    } finally {
      store.profile = null
    }
  })

  it('leaves the minus key available for negative skin temperature changes', async () => {
    const { wrapper, save } = await open()
    const field = wrapper.get('input[name="skinTemp"]')
    expect(field.attributes('inputmode')).toBeUndefined()
    await field.setValue('-0,5')
    expect(await save()).toEqual({ skinTemp: -0.5 })
  })

  it('saves decimal commas in measurements and sleep hours', async () => {
    const { wrapper, save } = await open()
    await wrapper.get('input[name="weight"]').setValue('72,5')
    await wrapper.get('input[name="sleepHours"]').setValue('7,5')
    expect(await save()).toEqual({ weight: 72.5, sleepHours: 7.5, sleepSecs: 27000 })
  })

  it('keeps an invalid entry from clearing a stored measurement', async () => {
    const { wrapper, fetchMock } = await open()
    await wrapper.get('input[name="weight"]').setValue('72,,5')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    await vi.waitFor(() => expect(wrapper.text()).toContain('validation_number'))
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
