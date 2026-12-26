// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref } from 'vue'
import PublicContactMethods from '../../../../../app/components/public/PublicContactMethods.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: ref((key: string) => key) })
}))

describe('PublicContactMethods safe link rendering', () => {
  it('renders anchors for http, https, and mailto links and plain text for invalid URLs', () => {
    const wrapper = mount(PublicContactMethods, {
      props: {
        methods: [
          { id: '1', type: 'link', label: 'Website', value: 'https://coach.example.com' },
          { id: '2', type: 'link', label: 'Mail Link', value: 'mailto:coach@example.com' },
          { id: '3', type: 'link', label: 'Legacy', value: 'javascript:void(0)' }
        ]
      },
      global: {
        stubs: { UIcon: true }
      }
    })

    const anchors = wrapper.findAll('a')
    expect(anchors.map((a) => a.attributes('href'))).toEqual([
      'https://coach.example.com',
      'mailto:coach@example.com'
    ])
    expect(wrapper.text()).toContain('Legacy')
  })
})
