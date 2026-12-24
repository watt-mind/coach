// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { computed } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import DailyCheckinModal from '../../../../app/components/dashboard/DailyCheckinModal.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))

const openWith = async (checkin: Record<string, unknown>) => {
  const fetchMock: any = vi.fn(async (url: string) => {
    if (url.includes('today')) return checkin
    return url.includes('quota') ? { quotas: [] } : []
  })
  fetchMock.raw = vi.fn().mockResolvedValue({ _data: null })
  vi.stubGlobal('$fetch', fetchMock)
  const wrapper = await mountSuspended(DailyCheckinModal, { shallow: true, props: { open: false } })
  await wrapper.setProps({ open: true })
  const vm = wrapper.vm as any
  await vi.waitFor(() => expect(vm.localQuestions).toHaveLength(1))
  const sentBody = async () => {
    await vm.submit()
    return fetchMock.mock.calls.find(([url]: [string]) => url.includes('answer'))?.[1].body
  }
  return { vm, sentBody }
}

describe('DailyCheckinModal notes', () => {
  const checkin = {
    id: 'c1',
    status: 'PROCESSING',
    questions: [{ id: 'q', text: 'Rested?', answer: 'YES' }],
    userNotes: 'Saved note'
  }

  it('shows the saved note while regenerating and does not send it back unedited', async () => {
    const { vm, sentBody } = await openWith(checkin)

    expect(vm.userNotes).toBe('Saved note')
    expect(await sentBody()).not.toHaveProperty('userNotes')
  })

  it('sends an emptied note so it can be cleared', async () => {
    const { vm, sentBody } = await openWith(checkin)
    vm.userNotes = ''

    expect(await sentBody()).toMatchObject({ userNotes: '' })
  })
})
