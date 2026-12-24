// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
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
  async function mountForm() {
    const fetchMock = vi.fn().mockResolvedValue({})
    vi.stubGlobal('$fetch', fetchMock)
    const wrapper = await mountSuspended(PlanSettingsForm, { shallow: true, props: { plan } })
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

  it('sends the volume only when it changed', async () => {
    const { wrapper, vm, fetchMock } = await mountForm()
    await vm.save(false)
    expect(fetchMock.mock.calls[0]![1].body.volumeHours).toBeUndefined()

    vm.volumeHours = 8
    await vm.save(true)
    await flushPromises()
    expect(fetchMock.mock.calls[1]).toMatchObject([
      '/api/plans/plan-1/settings',
      { method: 'PATCH', body: { volumeHours: 8, recoveryRhythm: 3 } }
    ])
    expect(wrapper.emitted('saved')).toEqual([[false], [true]])
  })

  it('does not accept an emptied volume', async () => {
    const { vm } = await mountForm()
    vm.volumeHours = ''
    expect(vm.isValid).toBe(false)
  })
})
