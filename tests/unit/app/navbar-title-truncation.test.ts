// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { describe, expect, it } from 'vitest'
import { UDashboardGroup, UDashboardNavbar } from '#components'
import { h } from 'vue'

describe('dashboard navbar title (CW-529)', () => {
  it('lays a plain-text title out as a block so it can show an ellipsis', async () => {
    const wrapper = await mountSuspended({
      render: () =>
        h(UDashboardGroup, () => h(UDashboardNavbar, { title: 'Upload Workouts', toggle: false }))
    })
    const title = wrapper.find('[data-slot="title"]')

    expect(title.classes()).toContain('truncate')
    expect(title.classes()).toContain('[&:not(:has(*))]:block')
    expect(title.element.children).toHaveLength(0)
  })
})
