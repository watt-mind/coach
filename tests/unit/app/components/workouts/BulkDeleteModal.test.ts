// @vitest-environment nuxt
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
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))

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
