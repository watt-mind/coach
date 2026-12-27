// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'

import PlanSettingsForm from '../../../../../app/components/plans/PlanSettingsForm.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const t = (key: string) => key
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    useTranslate: () => ({ t: Object.assign(t, { value: t }) })
  }
})
mockNuxtImport('useFormat', () => () => ({
  getUserLocalDate: () => new Date('2026-03-04T00:00:00Z')
}))
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))

const week = (endDate: string, volumeTargetMinutes: number, isRecovery = false) => ({
  endDate,
  volumeTargetMinutes,
  isRecovery
})
const plan = {
  id: 'plan-1',
  recoveryRhythm: 3,
  strategy: 'POLARIZED',
  customInstructions: 'No Mondays',
  blocks: [
    { weeks: [week('2026-03-01', 600), week('2026-03-08', 390), week('2026-03-15', 240, true)] }
  ]
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('PlanSettingsForm (CW-1218)', () => {
  async function mountForm(extra = {}) {
    const fetchMock = vi.fn().mockResolvedValue({})
    vi.stubGlobal('$fetch', fetchMock)
    const wrapper = await mountSuspended(PlanSettingsForm, {
      shallow: true,
      props: { plan: { ...plan, ...extra } }
    })
    return { wrapper, vm: wrapper.vm as any, fetchMock }
  }

  it('starts with the settings of the plan and the volume of the coming weeks', async () => {
    const { vm } = await mountForm()
    expect([vm.volumeHours, vm.recoveryRhythm, vm.strategy, vm.customInstructions]).toEqual([
      6.5,
      3,
      'POLARIZED',
      'No Mondays'
    ])
  })

  it('sends only what changed', async () => {
    const { wrapper, vm, fetchMock } = await mountForm()
    vm.customInstructions = 'No Tuesdays'
    await vm.save(false)
    expect(fetchMock.mock.calls[0]![1].body).toEqual({ customInstructions: 'No Tuesdays' })

    vm.volumeHours = 8
    await vm.save(true)
    await flushPromises()
    expect(fetchMock.mock.calls[1]).toMatchObject([
      '/api/plans/plan-1/settings',
      { method: 'PATCH', body: { volumeHours: 8 } }
    ])
    expect(wrapper.emitted('saved')).toEqual([[false], [true]])
  })

  it('offers the approach of a plan built in the architect', async () => {
    const { vm } = await mountForm({ strategy: 'BASE_BUILD_PEAK' })
    expect(vm.strategyOptions[0]).toEqual({ value: 'BASE_BUILD_PEAK', label: 'Base build peak' })
  })

  it('saves open availability changes first, and stops when that fails', async () => {
    const { wrapper, vm, fetchMock } = await mountForm()
    const days = [{ dayOfWeek: 1, slots: [] }]
    vm.availabilityForm = { getChangedDays: () => days }
    fetchMock.mockRejectedValueOnce(new Error('offline'))

    await vm.save(true)
    expect(fetchMock.mock.calls).toEqual([
      ['/api/availability', { method: 'PATCH', body: { availability: days } }]
    ])
    expect(wrapper.emitted('saved')).toBeUndefined()

    await vm.save(true)
    expect(fetchMock.mock.calls[2]![0]).toBe('/api/plans/plan-1/settings')
    expect(wrapper.emitted('saved')).toEqual([[true]])
  })

  it('keeps availability changes while the editor is collapsed', async () => {
    const { vm, fetchMock } = await mountForm()
    fetchMock.mockResolvedValueOnce([])
    await vm.toggleAvailability()
    await flushPromises()
    const days = [{ dayOfWeek: 1, slots: [] }]
    vm.availabilityForm.getChangedDays = () => days
    await vm.toggleAvailability()
    await flushPromises()

    await vm.save(false)
    expect(fetchMock.mock.calls[1]).toEqual([
      '/api/availability',
      { method: 'PATCH', body: { availability: days } }
    ])
  })

  it('does not accept an emptied volume', async () => {
    const { vm } = await mountForm()
    vm.volumeHours = ''
    expect(vm.isValid).toBe(false)
  })

  it('locks the fields while the settings are saved', async () => {
    const pending = Promise.withResolvers<unknown>()
    vi.stubGlobal('$fetch', () => pending.promise)
    const wrapper = await mountSuspended(PlanSettingsForm, { props: { plan } })
    const saving = (wrapper.vm as any).save(false)
    await nextTick()
    expect(wrapper.get('fieldset').attributes('disabled')).toBeDefined()
    expect(wrapper.get('fieldset').find('textarea').exists()).toBe(true)
    // Browsers send pointerdown inside a disabled fieldset, which opens a select
    const selects = wrapper.findAll('fieldset [role="combobox"]')
    expect(selects).toHaveLength(2)
    for (const select of selects) expect(select.attributes('disabled')).toBeDefined()

    pending.resolve({})
    await saving
    await nextTick()
    expect(wrapper.get('fieldset').attributes('disabled')).toBeUndefined()
  })
})
