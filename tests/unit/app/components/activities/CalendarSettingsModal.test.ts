// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { describe, expect, it, vi } from 'vitest'
import Modal from '../../../../../app/components/activities/CalendarSettingsModal.vue'

const { store } = vi.hoisted(() => ({
  store: { user: { dashboardSettings: {} }, updateDashboardSettings: vi.fn(async () => {}) }
}))
mockNuxtImport('useUserStore', () => () => store)

vi.mock('@tolgee/vue', async (importOriginal) => {
  const translate = (key: string) => key
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) })
  }
})

describe('CalendarSettingsModal', () => {
  it('saves nothing when it is only opened', async () => {
    const wrapper = await mountSuspended(Modal, { shallow: true, props: { open: false } })

    await wrapper.setProps({ open: true })
    await wrapper.setProps({ open: false })

    expect(store.updateDashboardSettings).not.toHaveBeenCalled()
  })

  it('saves a change at once when the dialog closes', async () => {
    const wrapper = await mountSuspended(Modal, { shallow: true, props: { open: true } })
    const vm = wrapper.vm as any

    vm.settings.showWellness = !vm.settings.showWellness
    await wrapper.setProps({ open: false })

    expect(store.updateDashboardSettings).toHaveBeenCalledWith({
      activityCalendar: expect.objectContaining({ showWellness: vm.settings.showWellness })
    })
  })
})
