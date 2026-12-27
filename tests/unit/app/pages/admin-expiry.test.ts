// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { it, expect, vi } from 'vitest'
import Messages from '../../../../app/pages/admin/system-messages.vue'
mockNuxtImport('useFetch', () => () => ({ data: ref([]), refresh: vi.fn() }))
it('preserves the original instant on a title-only edit during the repeated hour', async () => {
  const wrapper = await mountSuspended(Messages, { shallow: true })
  const vm = wrapper.vm as any
  const expiresAt = '2026-10-25T00:30:45.000Z'
  vm.openEditModal({ id: 'm', expiresAt })
  const save = vi.fn().mockResolvedValue({})
  vi.stubGlobal('$fetch', save)
  try {
    await vm.onSubmit({ data: { title: 'New', expiresAt: vm.state.expiresAt } })
    expect(save.mock.calls[0]?.[1].body.expiresAt).toBe(expiresAt)
  } finally {
    vi.unstubAllGlobals()
  }
})
