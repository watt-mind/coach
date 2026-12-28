// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import RecommendationsPage from '../../../../../app/pages/recommendations/index.vue'

vi.mock('@tolgee/vue', () => {
  const translate = (key: string) => key
  return { useTranslate: () => ({ t: Object.assign(translate, { value: translate }) }) }
})
const { requests, openLimits } = vi.hoisted(() => ({
  requests: [] as any[],
  openLimits: [] as number[]
}))

mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))
mockNuxtImport('useFetch', () => (url: string, options: any = {}) => {
  const value = (key: string) => toValue(options.query?.[key])
  const load = () => {
    if (url.endsWith('categories')) return []
    if (value('status') !== 'CLOSED') {
      openLimits.push(value('limit'))
      return value('isPinned') ? [] : [{ id: 'open', llmUsageId: 'usage-1', priority: 'low' }]
    }
    requests.push({ page: value('page'), limit: value('limit') })
    return {
      total: 57,
      recommendations: Array.from({ length: Math.min(57, value('limit')) }, (_, i) => ({
        id: `closed-${i}`,
        llmUsageId: 'usage-1',
        priority: i === 1 ? 'high' : 'low'
      }))
    }
  }
  const data = computed(load)
  return { data, pending: ref(false), error: ref(null), refresh: vi.fn() }
})

describe('Recommendations page', () => {
  afterEach(() => vi.unstubAllGlobals())

  const Card = {
    name: 'RecommendationCard',
    props: ['recommendation'],
    emits: ['update-status', 'rated'],
    template: '<i class="card" />'
  }
  const mountPage = async () => {
    setActivePinia(createPinia())
    const slots = '<div><slot name="header" /><slot name="body" /><slot /></div>'
    const wrapper = await mountSuspended(RecommendationsPage as any, {
      shallow: true,
      global: {
        renderStubDefaultSlot: true,
        stubs: { UDashboardPanel: { template: slots }, RecommendationCard: Card }
      }
    })
    const page = wrapper.vm as any
    page.isHistoryOpen = true
    await flushPromises()
    const cards = () => wrapper.findAllComponents(Card)
    return { wrapper, cards, page }
  }

  it('counts the whole history and loads more of it, newest first', async () => {
    const { wrapper, cards, page } = await mountPage()
    expect(wrapper.text()).toContain('57')
    expect(cards()).toHaveLength(51)
    expect(cards()[1]!.props('recommendation').id).toBe('closed-0')

    page.historyLimit += 50
    await flushPromises()

    expect(cards()).toHaveLength(58)
    expect(requests.at(-1)).toEqual({ page: 1, limit: 100 })
  })

  it('asks for every open recommendation, not only the newest 50', async () => {
    await mountPage()

    expect(openLimits.length).toBeGreaterThan(0)
    expect(openLimits.every((limit) => limit >= 1000)).toBe(true)
  })

  it('shows a rating on every card of the same generation', async () => {
    const { cards } = await mountPage()
    cards()[0]!.vm.$emit('rated', cards()[0]!.props('recommendation'), {
      feedback: 'THUMBS_DOWN',
      feedbackText: ''
    })
    await flushPromises()
    expect(cards()[5]!.props('recommendation').feedback).toBe('THUMBS_DOWN')
  })

  it('names the shown version when it dismisses', async () => {
    const fetchMock: any = vi.fn(async () => ({}))
    fetchMock.raw = vi.fn(async () => ({ _data: null }))
    vi.stubGlobal('$fetch', fetchMock)
    const { page } = await mountPage()
    await page.updateStatus({ id: 'open', generatedAt: '2026-08-10T00:00:00.000Z' }, 'DISMISSED')
    expect(fetchMock).toHaveBeenCalledWith('/api/recommendations/open', {
      method: 'PATCH',
      body: { status: 'DISMISSED', generatedAt: '2026-08-10T00:00:00.000Z' }
    })
  })
})
