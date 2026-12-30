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
  completed: undefined as ((run: unknown) => Promise<void>) | undefined,
  failed: undefined as ((run: unknown) => Promise<void>) | undefined
}))
mockNuxtImport('useUserRunsState', () => () => ({
  onTaskCompleted: (_task: string, handler: (run: unknown) => Promise<void>) => {
    taskHandlers.completed = handler
  },
  onTaskFailed: (_task: string, handler: (run: unknown) => Promise<void>) => {
    taskHandlers.failed = handler
  }
}))

describe('DailyCheckinModal reopened', () => {
  it('drops the choices that were never saved', async () => {
    const { vm } = await openWith(
      {
        id: 'c1',
        status: 'COMPLETED',
        questions: [
          { id: 'a', text: 'Rested?', answer: 'YES' },
          { id: 'b', text: 'Sore?' }
        ]
      },
      null,
      2
    )
    vm.answers.a = 'NO'
    vm.answers.b = 'YES'

    await vm.fetchToday()

    expect(vm.answers).toEqual({ a: 'YES' })
  })
})

describe('DailyCheckinModal background refresh', () => {
  const questions = [
    { id: 'a', text: 'Rested?', answer: 'YES' },
    { id: 'b', text: 'Sore?', answer: 'YES' },
    { id: 'c', text: 'Hungry?' }
  ]

  it('keeps unsaved choices and removals, and takes newer answers', async () => {
    let today: any = { id: 'c1', status: 'COMPLETED', questions }
    const { vm } = await openWith(today, () => today, 3)
    vm.answers.a = 'NO'
    vm.removeQuestion('c')
    today = { ...today, questions: [questions[0], { ...questions[1], answer: 'NO' }, questions[2]] }

    await taskHandlers.completed!({})

    expect(vm.answers).toEqual({ a: 'NO', b: 'NO' })
    expect(vm.localQuestions.map((q: any) => q.id)).toEqual(['a', 'b'])
  })

  it('drops a choice whose question was replaced under the same id', async () => {
    let today: any = { id: 'c1', status: 'COMPLETED', questions }
    const { vm } = await openWith(today, () => today, 3)
    vm.answers.a = 'NO'
    today = { ...today, questions: [{ id: 'a', text: 'Slept well?' }] }

    await taskHandlers.completed!({})

    expect(vm.answers).toEqual({})
    expect(vm.localQuestions).toHaveLength(1)
  })
})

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
      body: {
        expectedQuestions: questions,
        questions: [{ id: 'q', text: 'Rested?', answer: 'YES' }]
      }
    })
  })

  it('shows the saved questions and preserves the note after a removal conflict', async () => {
    const { vm, fetchMock } = await openWith({ ...checkin, status: 'COMPLETED' })
    vm.removeQuestion('q')
    vm.userNotes = 'Draft'
    const questions = [{ id: 'q', text: 'Rested?', answer: 'NO' }]
    fetchMock.mockRejectedValueOnce({
      statusCode: 409,
      data: { data: { questions, status: 'COMPLETED' } }
    })
    await vm.submit()
    expect(vm.localQuestions).toEqual(questions)
    expect(vm.answers.q).toBe('NO')
    expect(vm.userNotes).toBe('Draft')
  })
  it('keeps a choice for an unchanged question after a conflict', async () => {
    const questions = [{ id: 'q', text: 'Rested?' }]
    const { vm, fetchMock } = await openWith({ ...checkin, status: 'COMPLETED', questions })
    vm.answers.q = 'YES'
    fetchMock.mockRejectedValueOnce({
      statusCode: 409,
      data: { data: { questions, status: 'COMPLETED' } }
    })
    await vm.submit()
    expect(vm.answers).toEqual({ q: 'YES' })
  })
  it('does not carry answers from a history entry over to today', async () => {
    const today = { ...checkin, status: 'COMPLETED', questions: [{ id: 'q', text: 'Rested?' }] }
    const { vm, sentBody } = await openWith(today)

    vm.loadCheckinIntoEditor({ ...checkin, id: 'old', status: 'COMPLETED' })
    await vm.fetchToday()

    expect(await sentBody()).toMatchObject({ checkinId: 'c1', answers: {} })
  })
})

it('keeps replaced questions hidden while the job is queued and running', async () => {
  const old = {
    id: 'c1',
    updatedAt: '2026-03-15T10:00Z',
    status: 'COMPLETED',
    questions: [{ id: 'q', text: 'Old?', answer: 'YES' }]
  }
  let today = old
  const { vm, fetchMock } = await openWith(old, () => today)
  fetchMock.mockResolvedValueOnce({ ...old, status: 'PENDING' })
  await vm.generate(true)
  await vm.fetchToday(true)
  expect(vm.localQuestions).toEqual([])
  expect(vm.isPending).toBe(true)
  today = { ...old, status: 'PROCESSING' }
  await vm.fetchToday(true)
  expect(vm.localQuestions).toEqual([])
  today = {
    ...old,
    updatedAt: '2026-03-15T10:02Z',
    questions: [{ id: 'q', text: 'New?', answer: '' }]
  }
  await vm.fetchToday(true)
  expect(vm.localQuestions[0].text).toBe('New?')
  expect(vm.answers.q).toBeUndefined()
})

it.each(['a poll', 'the failed job'])(
  'shows the earlier answers again after a failed regeneration, told by %s',
  async (told) => {
    const old = {
      id: 'c1',
      updatedAt: '2026-03-15T10:00Z',
      status: 'COMPLETED',
      questions: [{ id: 'q', text: 'Rested?', answer: 'YES' }]
    }
    let today = old
    const { vm, fetchMock } = await openWith(old, () => today)
    fetchMock.mockResolvedValueOnce({ ...old, status: 'PENDING' })
    await vm.generate(true)
    today = { ...old, updatedAt: '2026-03-15T10:01Z' }
    if (told === 'a poll') await vm.fetchToday(true)
    else await taskHandlers.failed!({ status: 'FAILED' })
    expect(vm.isPending).toBe(false)
    expect(vm.error).toBe(null)
    expect(vm.answers).toEqual({ q: 'YES' })
  }
)

it('stops waiting for a regeneration that never started', async () => {
  const old = {
    id: 'c1',
    updatedAt: '2026-03-15T10:00Z',
    status: 'COMPLETED',
    questions: [{ id: 'q', text: 'Rested?', answer: 'YES' }]
  }
  const { vm, fetchMock } = await openWith(old)
  fetchMock.mockResolvedValueOnce({ ...old, status: 'PENDING' })
  await vm.generate(true)
  await vm.fetchToday()
  expect(vm.isPending).toBe(true)
  const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 60_000)
  await vm.fetchToday()
  now.mockRestore()
  expect(vm.isPending).toBe(false)
  expect(vm.answers).toEqual({ q: 'YES' })
})

it('accepts repeated questions after the job confirms completion', async () => {
  const old = {
    id: 'c1',
    status: 'COMPLETED',
    updatedAt: '2026-03-15T10:00Z',
    questions: [{ id: 'q', text: 'Rested?' }]
  }
  let today = old
  const { vm, fetchMock } = await openWith(old, () => today)
  fetchMock.mockResolvedValueOnce({ ...old, status: 'PENDING' })
  await vm.generate(true)
  today = { ...old, updatedAt: '2026-03-15T10:01Z' }
  await taskHandlers.completed!({})
  expect(vm.isPending).toBe(false)
  expect(vm.localQuestions).toEqual(today.questions)
})

it('refreshes questions after a conflict without sending old answers or losing the note', async () => {
  const { vm, fetchMock, sentBody } = await openWith({
    id: 'c1',
    status: 'COMPLETED',
    questions: [{ id: 'q1', text: 'Rested?' }]
  })
  vm.userNotes = 'Keep this draft'
  vm.answers.q1 = 'YES'
  const questions = [{ id: 'q1', text: 'Sore?' }]
  fetchMock.mockRejectedValueOnce({ statusCode: 409, data: { data: { questions } } })
  expect(await sentBody()).toMatchObject({ questionTexts: { q1: 'Rested?' } })
  expect(vm.localQuestions).toEqual(questions)
  expect(vm.answers).toEqual({})
  expect(vm.userNotes).toBe('Keep this draft')
  await vm.submit()
  expect(
    fetchMock.mock.calls.filter(([url]: [string]) => url.includes('answer')).at(-1)[1].body
  ).toMatchObject({ questionTexts: { q1: 'Sore?' }, answers: {}, userNotes: 'Keep this draft' })
})
it('discards an unsaved answer when a refresh reuses an id for different text', async () => {
  const old = { id: 'c1', status: 'COMPLETED', questions: [{ id: 'q1', text: 'Rested?' }] }
  const { vm, fetchMock } = await openWith(old)
  vm.answers.q1 = 'YES'
  fetchMock.mockResolvedValueOnce({ ...old, questions: [{ id: 'q1', text: 'Sore?' }] })
  await vm.fetchToday(true)
  expect(vm.answers).toEqual({})
})
