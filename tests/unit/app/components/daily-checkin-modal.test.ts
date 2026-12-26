// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { computed } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import DailyCheckinModal from '../../../../app/components/dashboard/DailyCheckinModal.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))

const openWith = async (
  checkin: Record<string, unknown>,
  today?: (() => unknown) | null,
  shown = 1
) => {
  const fetchMock: any = vi.fn(async (url: string) => {
    if (url.includes('today')) return today ? today() : checkin
    if (url.includes('generate')) return checkin
    return url.includes('quota') ? { quotas: [] } : []
  })
  fetchMock.raw = vi.fn().mockResolvedValue({ _data: null })
  vi.stubGlobal('$fetch', fetchMock)
  const wrapper = await mountSuspended(DailyCheckinModal, { shallow: true, props: { open: false } })
  await wrapper.setProps({ open: true })
  const vm = wrapper.vm as any
  await vi.waitFor(() => expect(vm.localQuestions).toHaveLength(shown))
  const sentBody = async () => {
    await vm.submit()
    return fetchMock.mock.calls.find(([url]: [string]) => url.includes('answer'))?.[1].body
  }
  return { vm, sentBody, fetchMock }
}

const taskHandlers = vi.hoisted(() => ({
  completed: undefined as ((run: unknown) => Promise<void>) | undefined
}))
mockNuxtImport('useUserRunsState', () => () => ({
  onTaskCompleted: (_task: string, handler: (run: unknown) => Promise<void>) => {
    taskHandlers.completed = handler
  },
  onTaskFailed: () => {}
}))

describe('DailyCheckinModal notes', () => {
  const checkin = {
    id: 'c1',
    status: 'PROCESSING',
    questions: [{ id: 'q', text: 'Rested?', answer: 'YES' }],
    userNotes: 'Saved note'
  }

  it('sends only changed answers from a previously answered check-in', async () => {
    const { vm, sentBody } = await openWith(
      {
        ...checkin,
        status: 'COMPLETED',
        questions: [...checkin.questions, { id: 'b', answer: 'YES' }]
      },
      null,
      2
    )
    vm.answers.b = 'NO'
    expect((await sentBody()).answers).toEqual({ b: 'NO' })
  })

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

  it('keeps unsaved text when the generation task completes', async () => {
    const { vm } = await openWith(checkin)
    vm.userNotes = 'Typed meanwhile'

    await taskHandlers.completed!({})

    expect(vm.userNotes).toBe('Typed meanwhile')
  })

  it('does not switch away from a history entry when a late response arrives', async () => {
    let today: unknown = checkin
    const { vm, sentBody } = await openWith(checkin, () => today)
    let respond!: (value: unknown) => void
    today = new Promise((resolve) => (respond = resolve))

    const late = taskHandlers.completed!({})
    vm.loadCheckinIntoEditor({ ...checkin, id: 'old', status: 'COMPLETED' })
    vm.userNotes = 'Edited history note'
    respond({ ...checkin, status: 'COMPLETED' })
    await late

    expect(await sentBody()).toMatchObject({
      checkinId: 'old',
      userNotes: 'Edited history note'
    })
  })

  it('shows the saved note of an existing check-in returned by generate', async () => {
    const { vm } = await openWith(checkin)
    vm.userNotes = ''

    await vm.generate(false)

    expect(vm.userNotes).toBe('Saved note')
  })

  it('saves the reduced list after a question was removed', async () => {
    const questions = [
      { id: 'q', text: 'Rested?', answer: 'YES' },
      { id: 'r', text: 'Sore?' }
    ]
    const { vm, fetchMock } = await openWith(
      { ...checkin, status: 'COMPLETED', questions },
      null,
      2
    )

    vm.removeQuestion('r')
    await vm.submit()

    expect(fetchMock).toHaveBeenCalledWith('/api/checkin/c1', {
      method: 'PATCH',
      body: { questions: [{ id: 'q', text: 'Rested?', answer: 'YES' }] }
    })
  })

  it('does not carry answers from a history entry over to today', async () => {
    const today = { ...checkin, status: 'COMPLETED', questions: [{ id: 'q', text: 'Rested?' }] }
    const { vm, sentBody } = await openWith(today)

    vm.loadCheckinIntoEditor({ ...checkin, id: 'old', status: 'COMPLETED' })
    await vm.fetchToday()

    expect(await sentBody()).toMatchObject({ checkinId: 'c1', answers: {} })
  })
})
