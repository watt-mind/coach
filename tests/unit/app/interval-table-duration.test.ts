// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import IntervalTable from '../../../app/components/IntervalTable.vue'

vi.mock('@tolgee/vue', () => import('../mocks/tolgee-en'))
vi.mock('../../../app/stores/user', () => ({ useUserStore: () => ({ profile: {} }) }))

describe('IntervalTable durations', () => {
  it('carries rounded seconds into the minute', () => {
    const wrapper = mount(IntervalTable, {
      props: {
        title: 'Intervals',
        intervals: [{ type: 'WORK', start_time: 119.6, duration: 299.7 }]
      },
      global: { stubs: { UBadge: true } }
    })

    expect(wrapper.text()).toContain('2:00')
    expect(wrapper.text()).toContain('5:00')
    expect(wrapper.text()).not.toContain(':60')
  })
})
