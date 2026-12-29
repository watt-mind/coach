// @vitest-environment nuxt
import { createFetch } from 'ofetch'
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import BulkDeleteModal from '../../../../../app/components/workouts/BulkDeleteModal.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => computed(() => ({ getLanguage: () => 'en' }))
}))
const today = vi.hoisted(() => ({ value: '2027-01-05' }))
mockNuxtImport('useFormat', () => () => ({
  getUserLocalDate: () => new Date(`${today.value}T00:00:00Z`)
}))
const notify = vi.hoisted(() => vi.fn())
mockNuxtImport('useToast', () => () => ({ add: notify }))

const counts = { plannedWorkouts: 2, events: 0, notes: 0, total: 2 }
const ids = { plannedWorkouts: ['a', 'b'], events: [], notes: [] }

describe('bulk delete (CW-1410)', () => {
  let answers: Array<(value: unknown) => void>
  let vm: any
  let wrapper: any
  let fetchMock: any
  const bodies = () => fetchMock.mock.calls.map(([, options]: any) => options.body)

  beforeEach(async () => {
    answers = []
    fetchMock = vi.fn(() => new Promise((resolve) => answers.push(resolve)))
    vi.stubGlobal('$fetch', fetchMock)
    wrapper = await mountSuspended(BulkDeleteModal, {
      shallow: true,
      props: { modelValue: true }
    })
    vm = wrapper.vm
    fetchMock.mockClear()
    answers = []
  })
  afterEach(() => vi.unstubAllGlobals())

  it('drops a preview whose filters were changed while it was loading', async () => {
    void vm.previewDeletion()
    vm.filters.keyword = 'Run'
    await flushPromises()
    expect(vm.loading).toBe(false)

    answers[0]!({ success: true, counts, ids })
    await flushPromises()
    expect(vm.step).toBe('filter')

    await vm.executeDeletion()
    expect(bodies()).toHaveLength(1)
  })

  it('locks the confirmed selection during deletion and releases it on failure', async () => {
    void vm.previewDeletion()
    answers[0]!({ success: true, counts, ids })
    await flushPromises()
    const pending = Promise.withResolvers<never>()
    fetchMock.mockReturnValueOnce(pending.promise)
    const sending = vm.executeDeletion()
    await flushPromises()
    const locked = () => wrapper.find('ui-save-modal-stub').attributes('saving')
    expect(locked()).toBe('true')
    pending.reject(new Error('offline'))
    await sending
    await flushPromises()
    expect(locked()).not.toBe('true')
    expect(vm.step).toBe('confirm')
  })

  it('allows a long deletion and releases the confirmation when the server never answers', async () => {
    void vm.previewDeletion()
    answers[0]!({ success: true, counts, ids })
    await flushPromises()
    vi.useFakeTimers()
    try {
      vi.stubGlobal(
        '$fetch',
        createFetch({
          fetch: (_url, init) =>
            new Promise<Response>((_, reject) => {
              init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
            })
        })
      )
      void vm.executeDeletion()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(vm.deleting).toBe(true)
      await vi.advanceTimersByTimeAsync(4 * 60_000)
      expect(vm.deleting).toBe(false)
      expect(vm.step).toBe('confirm')
      expect(vm.preview.ids).toEqual(ids)
    } finally {
      vi.useRealTimers()
    }
  })

  it('explains a network failure without showing the request URL', async () => {
    const offline = new Error('[POST] "/api/workouts/planned/bulk-delete": Failed to fetch')
    fetchMock.mockRejectedValueOnce(offline)
    await vm.previewDeletion()
    expect(notify).toHaveBeenLastCalledWith(
      expect.objectContaining({ description: 'bulk_delete_preview_failed_desc' })
    )
    fetchMock.mockResolvedValueOnce({ counts, ids })
    await vm.previewDeletion()
    fetchMock.mockRejectedValueOnce(offline)
    await vm.executeDeletion()
    expect(notify).toHaveBeenLastCalledWith(
      expect.objectContaining({ description: 'bulk_delete_failed_desc' })
    )
  })

  it('deletes the items of the preview, once', async () => {
    void vm.previewDeletion()
    answers[0]!({ success: true, counts, ids })
    await flushPromises()
    expect(vm.step).toBe('confirm')

    void vm.executeDeletion()
    void vm.executeDeletion()
    expect(bodies()).toHaveLength(2)
    expect(bodies()[1]).toEqual({ ...bodies()[0], preview: false, ids })
  })

  it("offers the week after the athlete's current day each time it opens (CW-1425)", async () => {
    expect(vm.filters).toMatchObject({ startDate: '2027-01-06', endDate: '2027-01-12' })

    await wrapper.setProps({ modelValue: false })
    today.value = '2027-01-31'
    await wrapper.setProps({ modelValue: true })

    expect(vm.filters).toMatchObject({ startDate: '2027-02-01', endDate: '2027-02-07' })
  })
})
