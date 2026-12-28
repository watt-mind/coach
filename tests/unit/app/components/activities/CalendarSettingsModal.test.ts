// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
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

  it('shows the old value again after a failed save, so that it can be saved again', async () => {
    const wrapper = await mountSuspended(Modal, { shallow: true, props: { open: true } })
    const vm = wrapper.vm as any
    const before = vm.settings.showWellness
    store.updateDashboardSettings.mockRejectedValueOnce(new Error('offline'))

    vm.settings.showWellness = !before
    await wrapper.setProps({ open: false })
    await flushPromises()

    expect(vm.settings.showWellness).toBe(before)
  })

  it('sends a save only after the one before it was answered', async () => {
    const wrapper = await mountSuspended(Modal, { shallow: true, props: { open: true } })
    const vm = wrapper.vm as any
    let answer = () => {}
    store.updateDashboardSettings.mockClear()
    store.updateDashboardSettings.mockImplementationOnce(
      () => new Promise<void>((resolve) => (answer = resolve))
    )

    vm.settings.showWellness = !vm.settings.showWellness
    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    vm.settings.showWellness = !vm.settings.showWellness
    await wrapper.setProps({ open: false })
    expect(store.updateDashboardSettings).toHaveBeenCalledTimes(1)

    answer()
    await flushPromises()
    expect(store.updateDashboardSettings).toHaveBeenCalledTimes(2)
  })
})
