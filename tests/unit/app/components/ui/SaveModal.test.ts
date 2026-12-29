// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { expect, it } from 'vitest'
import SaveModal from '../../../../../app/components/ui/SaveModal.vue'

it('returns focus to the menu button when the selected item has gone away', async () => {
  const trigger = document.createElement('button')
  trigger.id = 'workout-actions'
  trigger.setAttribute('aria-haspopup', 'menu')
  const menu = document.createElement('div')
  menu.setAttribute('role', 'menu')
  menu.setAttribute('aria-labelledby', trigger.id)
  const item = menu.appendChild(document.createElement('button'))
  document.body.append(trigger, menu)
  const wrapper = await mountSuspended(SaveModal, {
    props: { open: false, saving: false, title: 'Rename folder' }
  })
  try {
    item.focus()
    await wrapper.setProps({ open: true })
    await flushPromises()
    expect(document.activeElement?.closest('[role="dialog"]')).toBeTruthy()
    menu.remove()
    await wrapper.setProps({ open: false })
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(document.activeElement).toBe(trigger)
  } finally {
    wrapper.unmount()
    menu.remove()
    trigger.remove()
  }
})
