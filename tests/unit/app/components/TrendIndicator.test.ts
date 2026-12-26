// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { describe, expect, it, vi } from 'vitest'
import TrendIndicator from '../../../../app/components/TrendIndicator.vue'

vi.mock('@tolgee/vue', () => import('../../mocks/tolgee-en'))

describe('TrendIndicator', () => {
  it('names the change, not its direction, where lower is better', async () => {
    const wrapper = await mountSuspended(TrendIndicator, {
      props: { current: 47, previous: 50, type: 'lower-is-better' }
    })
    expect(wrapper.text()).toBe('Better')
    await wrapper.setProps({ current: 53 })
    expect(wrapper.text()).toBe('Worse')
  })

  it.each([
    [55, 50, '+10%'],
    [6, 0.00005, '+6'],
    [3, 0, '+3'],
    [-4, -8, '+50%']
  ])('shows the change to %d from %d as %s', async (current, previous, text) => {
    const wrapper = await mountSuspended(TrendIndicator, {
      props: { current, previous, valueOnly: true }
    })
    expect(wrapper.text()).toBe(text)
  })
})
