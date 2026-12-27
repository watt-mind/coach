// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import PlanUseModal from '../../../../../app/components/plans/library/PlanUseModal.vue'

const { fetchMock, isCoachingModeState } = vi.hoisted(() => ({
  fetchMock: vi.fn(),
  isCoachingModeState: { value: false }
}))

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => {
    const t = (key: string) => key
    t.value = t
    return { t }
  }
}))

mockNuxtImport('useCoachingStore', () => () => ({
  get isCoachingMode() {
    return isCoachingModeState.value
  }
}))
mockNuxtImport('useServerMessage', () => () => ({ serverError: (e: any) => e?.message || '' }))
mockNuxtImport('useFormat', () => () => ({
  getUserLocalDate: () => new Date('2026-06-10T00:00:00.000Z')
}))
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))
mockNuxtImport('navigateTo', () => vi.fn())

const mountModal = () =>
  mountSuspended(PlanUseModal, {
    props: {
      open: true,
      plan: { id: 'plan-1', name: 'Base Builder' }
    },
    global: {
      stubs: {
        UModal: { template: '<div><slot name="body" /><slot name="footer" /></div>' },
        UFormField: { props: ['label'], template: '<div :data-label="label"><slot /></div>' },
        UInput: { template: '<input />' },
        USelectMenu: { props: ['items'], template: '<select :data-count="items.length" />' },
        UCheckbox: { template: '<input type="checkbox" />' },
        UButton: { template: '<button><slot /></button>' }
      }
    }
  })

describe('PlanUseModal athlete picker availability', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fetchMock.mockResolvedValue([
      { athleteId: 'athlete-1', athlete: { id: 'athlete-1', name: 'Alex' } }
    ])
    vi.stubGlobal('$fetch', fetchMock)
  })

  it('loads coached athletes and shows target selector on the coach own session', async () => {
    isCoachingModeState.value = false
    const wrapper = await mountModal()
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledWith('/api/coaching/athletes')
    expect(wrapper.find('[data-label="overview_apply_to"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('does not load coached athletes or show target selector while acting as an athlete', async () => {
    isCoachingModeState.value = true
    const wrapper = await mountModal()
    await flushPromises()

    expect(fetchMock).not.toHaveBeenCalled()
    expect(wrapper.find('[data-label="overview_apply_to"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
