// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { computed } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import WellnessModal from '../../../../app/components/WellnessModal.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

const openWith = async (wellness: Record<string, unknown>) => {
  // The analysis request never settles, which keeps the modal in its analyzing state
  const fetchMock = vi.fn((url: string) => {
    if (url === '/api/wellness/analyze') return new Promise(() => {})
    if (url.includes('/trend') || url.includes('/definitions')) return Promise.resolve([])
    return Promise.resolve(url.startsWith('/api/wellness/') ? { ...wellness } : {})
  })
  vi.stubGlobal('$fetch', fetchMock)
  const wrapper = await mountSuspended(WellnessModal, {
    props: { open: false, date: new Date('2026-01-02T00:00:00Z') },
    global: { stubs: { UModal: { template: '<div><slot name="body" /></div>' } } }
  })
  await wrapper.setProps({ open: true })
  await vi.waitFor(() => expect(wrapper.text()).toContain('wellness_modal_insights'))
  const card = () =>
    wrapper
      .findAll('button')
      .find((button) => /wellness_modal_analyze|wellness_modal_analyzing/.test(button.text()))
  return { wrapper, card, fetchMock }
}

describe('WellnessModal empty-state analysis card', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('shows a spinner and analyzing text while the analysis runs', async () => {
    const { card } = await openWith({ id: 'wellness-1' })
    expect(card()!.find('.animate-spin').exists()).toBe(false)

    await card()!.trigger('click')

    expect(card()!.text()).toContain('wellness_modal_analyzing')
    expect(card()!.find('.animate-spin').exists()).toBe(true)
    expect(card()!.attributes('disabled')).toBeDefined()
  })

  it('does not offer the card without a wellness record id', async () => {
    const { card } = await openWith({ hrv: 60 })

    expect(card()).toBeUndefined()
  })
})
