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
const navigate = vi.hoisted(() => vi.fn())
mockNuxtImport('navigateTo', () => navigate)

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

  it('repeats a failed start with the same id, and starts again with a new one', async () => {
    isCoachingModeState.value = true
    const wrapper = await mountModal()
    fetchMock.mockRejectedValueOnce(new Error('network')).mockResolvedValue({ success: true })
    for (let i = 0; i < 3; i++) {
      await wrapper.findAll('button').at(-1)!.trigger('click')
      await flushPromises()
    }

    const ids = fetchMock.mock.calls.map(([, options]) => options.body.activationId)
    expect(ids).toHaveLength(3)
    expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/)
    expect(ids[1]).toBe(ids[0])
    expect(ids[2]).not.toBe(ids[0])
    wrapper.unmount()
  })

  it('repeats applying a plan to an athlete with the same id (CW-1508)', async () => {
    isCoachingModeState.value = false
    const wrapper = await mountModal()
    await flushPromises()
    ;(wrapper.vm as any).selectedTargetUserId = 'athlete-1'
    fetchMock.mockClear()
    fetchMock
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValue({ success: true, createdCount: 1 })
    for (let i = 0; i < 3; i++) {
      await wrapper.findAll('button').at(-1)!.trigger('click')
      await flushPromises()
    }

    const ids = fetchMock.mock.calls
      .filter(([url]) => String(url).endsWith('/apply'))
      .map(([, options]) => options.body.activationId)
    expect(ids).toHaveLength(3)
    expect(ids[1]).toBe(ids[0])
    expect(ids[2]).not.toBe(ids[0])
    wrapper.unmount()
  })

  it('requires a new replacement choice after switching athletes', async () => {
    isCoachingModeState.value = false
    const wrapper = await mountModal()
    const state = (wrapper.vm as any).$.setupState
    state.selectedTargetUserId = 'a'
    await flushPromises()
    state.replaceFutureWorkouts = true
    state.selectedTargetUserId = 'b'
    await flushPromises()
    await state.confirmUsePlan()
    const [, options] = fetchMock.mock.calls.find(([url]) => url.endsWith('/apply'))!
    expect(options.body).toMatchObject({ athleteId: 'b', replaceFutureWorkouts: false })
    wrapper.unmount()
  })

  it('opens the submitted athlete and start week after a delayed application', async () => {
    isCoachingModeState.value = false
    const wrapper = await mountModal()
    await flushPromises()
    const state = (wrapper.vm as any).$.setupState
    state.selectedTargetUserId = 'a'
    state.startDate = '2027-01-03'
    const slow = Promise.withResolvers<unknown>()
    fetchMock.mockReturnValueOnce(slow.promise)
    const applying = state.confirmUsePlan()
    state.selectedTargetUserId = 'b'
    state.startDate = '2027-01-11'
    slow.resolve({ createdCount: 2 })
    await applying
    expect(navigate).toHaveBeenCalledWith('/coaching/calendar?athlete=a&date=2027-01-03')
    wrapper.unmount()
  })

  it('distinguishes athletes with the same name before applying a plan', async () => {
    isCoachingModeState.value = false
    fetchMock.mockResolvedValue(
      ['a', 'b'].map((id) => ({
        athleteId: id,
        athlete: { id, name: 'Alex', email: id + '@example.test' }
      }))
    )
    const wrapper = await mountModal()
    await flushPromises()
    expect((wrapper.vm as any).athleteTargetOptions.slice(1)).toEqual([
      { label: 'Alex (a@example.test)', value: 'a' },
      { label: 'Alex (b@example.test)', value: 'b' }
    ])
    wrapper.unmount()
  })

  it('takes a new id once the plan of the old one has ended', async () => {
    isCoachingModeState.value = true
    const wrapper = await mountModal()
    fetchMock.mockRejectedValueOnce({ statusCode: 409 }).mockResolvedValue({ success: true })
    for (let i = 0; i < 2; i++) {
      await wrapper.findAll('button').at(-1)!.trigger('click')
      await flushPromises()
    }

    const ids = fetchMock.mock.calls.map(([, options]) => options.body.activationId)
    expect(new Set(ids).size).toBe(2)
    wrapper.unmount()
  })
})
