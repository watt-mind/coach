// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { it, expect, vi } from 'vitest'
import Issue from '../../../../app/pages/admin/issues/[id].vue'
mockNuxtImport('useFetch', () => () => ({ data: ref(null), refresh: vi.fn() }))
it('posts one reply and keeps the following draft', async () => {
  const wrapper = await mountSuspended(Issue, { shallow: true })
  const vm = wrapper.vm as any
  const post = vi.fn().mockResolvedValue({})
  vi.stubGlobal('$fetch', post)
  try {
    vm.newComment = 'Sent'
    const first = vm.addComment()
    const second = vm.addComment()
    vm.newComment = 'Next'
    await Promise.all([first, second])
    expect(post).toHaveBeenCalledTimes(1)
    expect(vm.newComment).toBe('Next')
  } finally {
    vi.unstubAllGlobals()
  }
})
