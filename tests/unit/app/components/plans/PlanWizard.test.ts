// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import PlanWizard from '../../../../../app/components/plans/PlanWizard.vue'
import { useUserStore } from '../../../../../app/stores/user'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const t = (key: string) => key
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    useTranslate: () => ({ t: Object.assign(t, { value: t }) }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))

const mountWizard = async (profile: Record<string, unknown> | null) => {
  useUserStore().profile = profile as any
  const wrapper = await mountSuspended(PlanWizard, { shallow: true })
  return wrapper.vm as any
}

describe('PlanWizard defaults for a new athlete', () => {
  beforeEach(() => {
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue({ goals: [] }))
    vi.useFakeTimers({ now: new Date('2026-03-02T12:00:00Z'), toFake: ['Date'] })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('adds whole UTC weeks across the spring clock change', async () => {
    const vm = await mountWizard(null)
    vm.selectGoal({ id: 'goal' })
    vm.startDate = '2026-03-02'
    vm.durationWeeks = 6
    await vm.initializePlan()
    expect(globalThis.$fetch).toHaveBeenCalledWith(
      '/api/plans/initialize',
      expect.objectContaining({
        body: expect.objectContaining({ endDate: '2026-04-13T23:59:59.000Z' })
      })
    )
  })

  it.each([
    [{ age: 52 }, 3],
    [{ age: 30 }, 4],
    [{ age: null }, 4]
  ])('picks the recovery rhythm from the age in %j', async (profile, rhythm) => {
    expect((await mountWizard(profile)).recoveryRhythm).toBe(rhythm)
  })

  it('recommends blocks for a linked event six weeks away', async () => {
    const vm = await mountWizard(null)
    vm.selectGoal({
      id: 'goal-1',
      eventDate: null,
      targetDate: '2026-04-13T00:00:00.000Z',
      events: [{ date: '2026-04-13T00:00:00.000Z' }]
    })
    vm.recommendStrategy()

    expect(vm.strategy).toBe('BLOCK')
  })

  it('counts the weeks to the event from the chosen start date', async () => {
    const vm = await mountWizard(null)
    vm.selectGoal({
      id: 'goal-1',
      eventDate: null,
      targetDate: '2026-05-11T00:00:00.000Z',
      events: [{ date: '2026-05-11T00:00:00.000Z' }]
    })
    vm.startDate = '2026-03-30'
    vm.recommendStrategy()

    expect(vm.strategy).toBe('BLOCK')
  })
})
