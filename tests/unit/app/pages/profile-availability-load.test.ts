// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { ref } from 'vue'
import { expect, it, vi } from 'vitest'

import SettingsPage from '../../../../app/pages/profile/settings.vue'

vi.mock('@tolgee/vue', () => import('../../mocks/tolgee-en'))

const { retried } = vi.hoisted(() => ({ retried: vi.fn() }))
mockNuxtImport('useFetch', () => async (url: string) => {
  const failed = url === '/api/availability'
  return {
    data: ref(undefined),
    status: ref(failed ? 'error' : 'success'),
    refresh: failed ? retried : vi.fn()
  }
})

it('says that the schedule could not be loaded and offers to try again', async () => {
  const wrapper = await mountSuspended(SettingsPage, {
    shallow: true,
    global: {
      renderStubDefaultSlot: true,
      stubs: {
        UButton: { template: '<button><slot /></button>' },
        UDashboardPanel: { template: '<div><slot name="body" /></div>' },
        UCard: { template: '<div><slot name="header" /><slot /></div>' }
      }
    }
  })
  await flushPromises()

  expect(wrapper.text()).toContain('availability_load_failed')
  await wrapper.get('[data-testid="availability-retry"]').trigger('click')
  expect(retried).toHaveBeenCalled()
})
