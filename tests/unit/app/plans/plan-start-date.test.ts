// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { computed } from 'vue'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

import PlanUseModal from '../../../../app/components/plans/library/PlanUseModal.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

mockNuxtImport('navigateTo', () => vi.fn())

const toastAdd = vi.hoisted(() => vi.fn())
mockNuxtImport('useToast', () => () => ({ add: toastAdd }))

const fetchMock = vi.fn(async (request: unknown) => {
  const url = String(request)
  if (url === '/api/plans') return []
  if (url.includes('/architect')) return { id: 'plan-1', name: 'Base', blocks: [] }
  if (url.includes('/coaching/athletes')) return []
  return { createdCount: 1, deletedCount: 0 }
})
vi.stubGlobal('$fetch', fetchMock)
afterAll(() => vi.unstubAllGlobals())

async function mountModal() {
  const wrapper = await mountSuspended(PlanUseModal, {
    shallow: true,
    props: { plan: { id: 'plan-1', name: 'Base' } }
  })
  return (wrapper.vm as any).$.setupState
}

const sentTo = (url: string) =>
  (fetchMock.mock.calls as any[]).find(([called]) => called === url)?.[1]?.body

describe(`plan start date requests (TZ=${process.env.TZ})`, () => {
  beforeEach(() => fetchMock.mockClear())

  it('sends the selected day for library self activation', async () => {
    const state = await mountModal()
    state.startDate = '2026-01-01'

    await state.confirmUsePlan()

    expect(sentTo('/api/plans/plan-1/activate')).toEqual({
      startDate: '2026-01-01',
      activationId: expect.any(String)
    })
  })

  it('sends the selected day for library coach application', async () => {
    const state = await mountModal()
    state.selectedTargetUserId = 'athlete-1'
    state.startDate = '2026-01-01'

    await state.confirmUsePlan()

    expect(sentTo('/api/library/plans/plan-1/apply')).toEqual({
      startDate: '2026-01-01',
      athleteId: 'athlete-1',
      replaceFutureWorkouts: false,
      activationId: expect.any(String)
    })
  })

  it('names no number of workouts for a plan that has only notes (CW-1441)', async () => {
    const state = await mountModal()
    state.selectedTargetUserId = 'athlete-1'
    const description = async (createdCount: number) => {
      fetchMock.mockResolvedValueOnce({ createdCount, deletedCount: 0 })
      await state.confirmUsePlan()
      return toastAdd.mock.lastCall![0].description
    }

    expect(await description(0)).toBeUndefined()
    expect(await description(1)).toBe('overview_applied_added')
  })
})
