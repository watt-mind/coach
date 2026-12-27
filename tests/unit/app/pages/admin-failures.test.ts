// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { it, expect, vi } from 'vitest'
import Failed from '../../../../app/pages/admin/ai/failed-requests.vue'
const refresh = vi.hoisted(() => vi.fn())
mockNuxtImport('useFetch', () => () => ({
  data: ref(null),
  pending: ref(false),
  error: ref(new Error('500')),
  refresh
}))
it('offers a retry instead of an empty failure list when the request fails', async () => {
  const wrapper = await mountSuspended(Failed, {
    shallow: true,
    global: {
      stubs: {
        UDashboardPanel: { template: '<div><slot name="body"/></div>' },
        UButton: { template: '<button><slot/></button>' }
      }
    }
  })
  expect(wrapper.text()).not.toContain('No failed requests found')
  await wrapper.get('tbody button').trigger('click')
  expect(refresh).toHaveBeenCalledOnce()
})
