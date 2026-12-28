import { expect, it, vi } from 'vitest'
import { nextTick, ref, watch } from 'vue'
import { useClampedPage } from '../../../../app/composables/useClampedPage'

vi.stubGlobal('watch', watch)

it('leaves a page that the shorter list no longer has', async () => {
  const page = ref(2)
  const total = ref(21)
  useClampedPage(page, () => total.value, 20)
  for (const [count, expected] of [
    [22, 2],
    [20, 1],
    [0, 1]
  ] as const) {
    total.value = count
    await nextTick()
    expect(page.value).toBe(expected)
  }
})
