// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import AiFeedback from '../../../../app/components/AiFeedback.vue'
import RecommendationCard from '../../../../app/components/recommendations/RecommendationCard.vue'

vi.mock('@tolgee/vue', () => {
  const translate = (key: string) => key
  return {
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})

const mountCard = (recommendation: object) =>
  mountSuspended(RecommendationCard as any, {
    global: {
      mocks: { $t: ({ key }: { key: string }) => key },
      stubs: { UTooltip: { template: '<div><slot /></div>' }, UDropdownMenu: true, UModal: true }
    },
    props: {
      recommendation: {
        id: 'rec-1',
        title: 'Sleep more',
        description: 'Go to bed early',
        priority: 'high',
        sourceType: 'workout',
        metric: 'Sleep',
        generatedAt: '2026-08-10T00:00:00.000Z',
        status: 'ACTIVE',
        isPinned: false,
        llmUsageId: 'usage-1',
        ...recommendation
      }
    }
  })

describe('RecommendationCard', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    ['ACTIVE', false, true],
    ['COMPLETED', false, false],
    ['DISMISSED', false, false],
    ['DISMISSED', true, true]
  ])('%s, pinned %s: offers the pin: %s', async (status, isPinned, isShown) => {
    const wrapper = await mountCard({ status, isPinned })
    const pin = wrapper
      .findAll('button')
      .filter((b) => /^card_(un)?pin/.test(b.attributes('aria-label') ?? ''))
    expect(pin).toHaveLength(isShown ? 1 : 0)
  })

  it('shows the stored rating and one given on another card, and reports its own', async () => {
    const fetchMock: any = vi.fn(async () => ({}))
    fetchMock.raw = vi.fn(async () => ({ _data: null }))
    vi.stubGlobal('$fetch', fetchMock)
    const wrapper = await mountCard({ feedback: 'THUMBS_UP' })
    const pressed = () =>
      wrapper
        .findComponent(AiFeedback)
        .findAll('button')
        .map((button) => button.attributes('aria-pressed'))
    expect(pressed().slice(0, 2)).toEqual(['true', 'false'])

    const { recommendation } = wrapper.props() as any
    await wrapper.setProps({ recommendation: { ...recommendation, feedback: 'THUMBS_DOWN' } })
    expect(pressed().slice(0, 2)).toEqual(['false', 'true'])

    await wrapper.findComponent(AiFeedback).findAll('button')[0]!.trigger('click')
    await flushPromises()
    expect(wrapper.emitted('rated')![0]![1]).toEqual({ feedback: 'THUMBS_UP', feedbackText: '' })
  })
})
