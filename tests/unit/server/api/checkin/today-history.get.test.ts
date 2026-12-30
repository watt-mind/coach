import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  query: {} as Record<string, string>,
  findUnique: vi.fn(),
  findMany: vi.fn(),
  updateMany: vi.fn(),
  update: vi.fn(),
  isRunning: vi.fn()
}))

vi.mock('../../../../../server/utils/task-dispatcher', () => ({
  isTaskRunningForUser: mocks.isRunning
}))

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/date', () => ({
  getUserTimezone: vi.fn().mockResolvedValue('Europe/Berlin'),
  getUserLocalDate: vi.fn(() => new Date('2026-12-27T00:00:00Z'))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    dailyCheckin: {
      findUnique: mocks.findUnique,
      findMany: mocks.findMany,
      updateMany: mocks.updateMany,
      update: mocks.update
    }
  }
}))
vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('getQuery', () => mocks.query)

const today = (await import('../../../../../server/api/checkin/today.get')).default as any
const history = (await import('../../../../../server/api/checkin/history.get')).default as any

beforeEach(() => {
  vi.clearAllMocks()
  mocks.findMany.mockResolvedValue([])
  mocks.isRunning.mockResolvedValue(false)
})

describe('a check-in that seems stuck', () => {
  const updatedAt = new Date(Date.now() - 360_000)
  const stuck = { id: 'c1', status: 'PROCESSING', questions: [], updatedAt }

  it('is closed only if nothing wrote it since, and read again', async () => {
    const saved = { ...stuck, status: 'COMPLETED', questions: [{ id: 'q1' }] }
    // The worker saved between the read and the recovery, so nothing matches
    mocks.findUnique.mockResolvedValueOnce(stuck).mockResolvedValueOnce(saved)
    mocks.updateMany.mockResolvedValue({ count: 0 })

    await expect(today({})).resolves.toEqual(saved)
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: 'c1', status: 'PROCESSING', updatedAt },
      data: { status: 'FAILED' }
    })
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('stays open while the queue still has the job', async () => {
    mocks.findUnique.mockResolvedValue(stuck)
    mocks.isRunning.mockResolvedValue(true)

    await expect(today({})).resolves.toEqual(stuck)
    expect(mocks.isRunning).toHaveBeenCalledWith('generate-daily-checkin', 'user-1')
    expect(mocks.updateMany).not.toHaveBeenCalled()
  })

  it('is closed after the limit of the job when the queue cannot answer', async () => {
    mocks.findUnique.mockResolvedValue(stuck)
    mocks.isRunning.mockRejectedValue(new Error('queue down'))
    mocks.updateMany.mockResolvedValue({ count: 1 })

    await today({})
    expect(mocks.updateMany).toHaveBeenCalledOnce()
  })

  it.each(['PROCESSING', 'COMPLETED'])(
    'is left alone within the limit, without asking the queue (%s)',
    async (status) => {
      mocks.findUnique.mockResolvedValue({
        ...stuck,
        status,
        updatedAt: new Date(Date.now() - (status === 'COMPLETED' ? 360_000 : 120_000))
      })

      await today({})
      expect(mocks.isRunning).not.toHaveBeenCalled()
      expect(mocks.updateMany).not.toHaveBeenCalled()
    }
  )
})

describe('check-ins stored by earlier releases', () => {
  const updatedAt = new Date()
  const row = { id: 'c1', status: 'COMPLETED', updatedAt }

  it('shows answers that a failed regeneration had hidden', async () => {
    const questions = [{ id: 'q1', text: 'Rested?', answer: 'YES' }]
    const failed = { ...row, status: 'FAILED', questions }
    mocks.findUnique.mockResolvedValueOnce(failed).mockResolvedValueOnce({ ...row, questions })
    await expect(today({})).resolves.toMatchObject({ status: 'COMPLETED' })
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: 'c1', status: 'FAILED', updatedAt },
      data: { status: 'COMPLETED' }
    })
  })

  it('gives questions with the same id one of their own', async () => {
    const questions = [
      { id: 'q1', text: 'Rested?', answer: 'YES' },
      { id: 'q1', text: 'Sore?' },
      { id: 'q2', text: 'Ill?' },
      { text: 'Hungry?' }
    ]
    mocks.findUnique.mockResolvedValue({ ...row, questions })
    mocks.updateMany.mockResolvedValue({ count: 1 })
    const shown = await today({})
    expect(shown.questions.map((question: any) => question.id)).toEqual(['q1', 'q3', 'q2', 'q4'])
    expect(shown.questions[0]).toEqual(questions[0])
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: 'c1', questions: { equals: questions } },
      data: { questions: shown.questions, updatedAt }
    })
  })
})

describe('check-in history', () => {
  it.each([
    [undefined, '2026-12-14'],
    ['14', '2026-12-14'],
    ['1', '2026-12-27'],
    ['-5', '2026-12-27']
  ])('limit %s starts on %s', async (limit, first) => {
    mocks.query = limit ? { limit } : {}
    await history({})

    const { date } = mocks.findMany.mock.calls[0]![0].where
    expect(date.gte).toEqual(new Date(`${first}T00:00:00Z`))
    expect(date.lte).toEqual(new Date('2026-12-27T23:59:59.999Z'))
  })
})
