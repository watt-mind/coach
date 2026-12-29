import { beforeEach, describe, expect, it, vi } from 'vitest'

const { update } = vi.hoisted(() => ({ update: vi.fn() }))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('readBody', async (event: any) => event.body)

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/repositories/dailyCheckinRepository', () => ({
  dailyCheckinRepository: {
    findById: vi.fn().mockResolvedValue({ id: 'c1', userId: 'user-1', questions: [] }),
    update
  }
}))

describe('POST /api/checkin/answer', () => {
  beforeEach(() => {
    update.mockReset()
  })

  it.each([
    ['saves a note', { userNotes: 'Slept badly' }, 'Slept badly'],
    ['clears an emptied note', { userNotes: '' }, null],
    ['keeps the saved note when none is sent', {}, undefined]
  ])('%s', async (_label, notes, expected) => {
    const handler = (await import('../../../../../server/api/checkin/answer.post')).default
    await handler({ body: { checkinId: 'c1', answers: {}, ...notes } } as any)

    expect(update.mock.calls[0]![1].userNotes).toBe(expected)
  })
})

it('reapplies the changed answer after another question was saved', async () => {
  const { dailyCheckinRepository: repo } =
    await import('../../../../../server/utils/repositories/dailyCheckinRepository')
  const current = (answer: string) =>
    ({
      id: 'c1',
      userId: 'user-1',
      questions: [
        { id: 'a', answer },
        { id: 'b', answer: 'YES' }
      ]
    }) as any
  vi.mocked(repo.findById)
    .mockResolvedValueOnce(current('YES'))
    .mockResolvedValueOnce(current('NO'))
  update
    .mockReset()
    .mockRejectedValueOnce({ code: 'P2025' })
    .mockImplementationOnce((_, data) => data)
  const handler = (await import('../../../../../server/api/checkin/answer.post')).default
  const result = await handler({ body: { checkinId: 'c1', answers: { b: 'NO' } } } as any)
  expect(result.questions).toEqual([
    { id: 'a', answer: 'NO' },
    { id: 'b', answer: 'NO' }
  ])
  expect(update.mock.calls[0]![2]).toEqual(current('YES').questions)
})

it('completes a check-in when an answer is saved during regeneration', async () => {
  const { dailyCheckinRepository: repo } =
    await import('../../../../../server/utils/repositories/dailyCheckinRepository')
  vi.mocked(repo.findById).mockResolvedValueOnce({
    id: 'c1',
    userId: 'user-1',
    status: 'PROCESSING',
    questions: [{ id: 'q' }]
  } as any)
  update.mockReset().mockImplementationOnce((_, data) => data)
  const handler = (await import('../../../../../server/api/checkin/answer.post')).default
  expect(await handler({ body: { checkinId: 'c1', answers: { q: 'YES' } } } as any)).toMatchObject({
    status: 'COMPLETED',
    questions: [{ id: 'q', answer: 'YES' }]
  })
})

it.each(['stale page', 'write retry'])(
  'rejects a reused id for a different question on a %s',
  async (phase) => {
    const { dailyCheckinRepository: repo } =
      await import('../../../../../server/utils/repositories/dailyCheckinRepository')
    vi.stubGlobal('createError', (data: unknown) => data)
    const entry = (text: string) =>
      ({ id: 'c1', userId: 'user-1', questions: [{ id: 'q1', text }] }) as any
    update.mockReset()
    if (phase === 'write retry') {
      vi.mocked(repo.findById).mockResolvedValueOnce(entry('Rested?'))
      update.mockRejectedValueOnce({ code: 'P2025' })
    }
    vi.mocked(repo.findById).mockResolvedValueOnce(entry('Sore?'))
    const handler = (await import('../../../../../server/api/checkin/answer.post')).default
    const snapshot = phase === 'stale page' ? { questionTexts: { q1: 'Rested?' } } : {}
    await expect(
      handler({ body: { checkinId: 'c1', answers: { q1: 'YES' }, ...snapshot } } as any)
    ).rejects.toMatchObject({ statusCode: 409, data: { questions: entry('Sore?').questions } })
    expect(update).toHaveBeenCalledTimes(phase === 'write retry' ? 1 : 0)
  }
)

it('returns current questions if another device answered before removal', async () => {
  vi.stubGlobal('getRouterParam', () => 'c1')
  vi.stubGlobal('createError', (error: any) => error)
  const handler = (await import('../../../../../server/api/checkin/[id].patch')).default
  const { dailyCheckinRepository: repo } =
    await import('../../../../../server/utils/repositories/dailyCheckinRepository')
  const questions = [{ id: 'a', text: 'Ready?', answer: 'YES' }]
  vi.mocked(repo.findById).mockResolvedValue({
    id: 'c1',
    userId: 'user-1',
    questions,
    status: 'COMPLETED'
  } as any)
  update.mockRejectedValueOnce({ code: 'P2025' })
  await expect(
    handler({
      body: { questions: [], expectedQuestions: [{ ...questions[0], answer: null }] }
    } as any)
  ).rejects.toMatchObject({ statusCode: 409, data: { questions } })
  expect(update).toHaveBeenLastCalledWith('c1', expect.anything(), [
    { ...questions[0], answer: null }
  ])
})

it('retries overlapping legacy check-in edits against the latest answers', async () => {
  vi.stubGlobal('getRouterParam', () => 'c1')
  vi.stubGlobal('createError', (error: any) => error)
  const handler = (await import('../../../../../server/api/checkin/[id].patch')).default
  const { dailyCheckinRepository: repo } =
    await import('../../../../../server/utils/repositories/dailyCheckinRepository')
  const q = { id: 'a', text: 'Ready?', answer: 'YES' }
  const before = { userId: 'user-1', questions: [q, { id: 'b', text: 'Rested?' }] }
  const after = { ...before, questions: [{ ...q, answer: 'NO' }, before.questions[1]] }
  vi.mocked(repo.findById)
    .mockResolvedValueOnce(before as any)
    .mockResolvedValueOnce(after as any)
  update
    .mockReset()
    .mockRejectedValueOnce({ code: 'P2025' })
    .mockImplementationOnce((_, data) => data)
  const result = await handler({ body: { questions: [q] } } as any)
  expect(result.questions).toEqual([after.questions[0]])
  expect(update).toHaveBeenLastCalledWith('c1', expect.anything(), after.questions)
})

it('does not reinsert questions concurrently removed by another legacy editor', async () => {
  vi.stubGlobal('getRouterParam', () => 'c1')
  vi.stubGlobal('createError', (error: any) => error)
  const handler = (await import('../../../../../server/api/checkin/[id].patch')).default
  const { dailyCheckinRepository: repo } =
    await import('../../../../../server/utils/repositories/dailyCheckinRepository')
  const a = { id: 'a', text: 'Ready?' },
    b = { id: 'b', text: 'Rested?' }
  vi.mocked(repo.findById)
    .mockResolvedValueOnce({ userId: 'user-1', questions: [a, b] } as any)
    .mockResolvedValueOnce({ userId: 'user-1', questions: [b] } as any)
  update
    .mockReset()
    .mockRejectedValueOnce({ code: 'P2025' })
    .mockImplementationOnce((_, data) => data)
  const result = await handler({ body: { questions: [a] } } as any)
  expect(result.questions).toEqual([])
})

describe('legacy check-in answers during a concurrent change', () => {
  const original = { id: 'q', text: 'Rested?' }
  async function submit(current: object[], answer: string | null) {
    vi.stubGlobal('getRouterParam', () => 'c1')
    vi.stubGlobal('createError', (error: any) => error)
    const handler = (await import('../../../../../server/api/checkin/[id].patch')).default
    const { dailyCheckinRepository: repo } =
      await import('../../../../../server/utils/repositories/dailyCheckinRepository')
    vi.mocked(repo.findById)
      .mockResolvedValueOnce({ userId: 'user-1', questions: [original] } as any)
      .mockResolvedValueOnce({ userId: 'user-1', status: 'COMPLETED', questions: current } as any)
    update
      .mockReset()
      .mockRejectedValueOnce({ code: 'P2025' })
      .mockImplementationOnce((_, data) => data)
    return handler({ body: { questions: [{ ...original, answer }] } } as any)
  }
  it('does not clear another answer when an empty answer arrives as null', async () => {
    const current = [{ ...original, answer: 'YES' }]
    expect((await submit(current, null)).questions).toEqual(current)
  })
  it.each(['q', 'replacement'])('reports regenerated questions with id %s', async (id) => {
    const current = [{ id, text: 'Sore?' }]
    await expect(submit(current, 'YES')).rejects.toMatchObject({
      statusCode: 409,
      data: { questions: current, status: 'COMPLETED' }
    })
    expect(update).toHaveBeenCalledOnce()
  })
  it('accepts a simple removal without restoring the question', async () => {
    expect((await submit([], 'YES')).questions).toEqual([])
  })
})

it('refuses the answer of an older client to a question that was replaced', async () => {
  const { dailyCheckinRepository: repo } =
    await import('../../../../../server/utils/repositories/dailyCheckinRepository')
  vi.stubGlobal('createError', (data: unknown) => data)
  const questions = [{ id: 'q1-new', text: 'Do you feel unwell?' }]
  vi.mocked(repo.findById).mockResolvedValueOnce({
    id: 'c1',
    userId: 'user-1',
    status: 'COMPLETED',
    questions
  } as any)
  update.mockReset()
  const handler = (await import('../../../../../server/api/checkin/answer.post')).default
  await expect(
    handler({ body: { checkinId: 'c1', answers: { 'q1-old': 'YES' } } } as any)
  ).rejects.toMatchObject({ statusCode: 409, data: { questions } })
  expect(update).not.toHaveBeenCalled()
})

it('saves the answers to all questions of now beside one that the mobile app has kept', async () => {
  const { dailyCheckinRepository: repo } =
    await import('../../../../../server/utils/repositories/dailyCheckinRepository')
  vi.stubGlobal('createError', (data: unknown) => data)
  const questions = [{ id: 'q1-new', text: 'Do you feel unwell?' }]
  vi.mocked(repo.findById).mockResolvedValueOnce({
    id: 'c1',
    userId: 'user-1',
    status: 'COMPLETED',
    questions
  } as any)
  update.mockReset().mockImplementationOnce((_, data) => data)
  const handler = (await import('../../../../../server/api/checkin/answer.post')).default
  const answers = { 'q1-old': 'YES', 'q1-new': 'NO' }
  const saved = await handler({ body: { checkinId: 'c1', answers } } as any)
  expect(saved.questions).toEqual([{ ...questions[0], answer: 'NO' }])
})
