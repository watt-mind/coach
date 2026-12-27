import { beforeEach, describe, expect, it, vi } from 'vitest'

import handler from '../../../../../server/api/workouts/[id]/notes.patch'

const { repository } = vi.hoisted(() => {
  const repository = { getById: vi.fn(), update: vi.fn(), markAnalysisOutdated: vi.fn() }
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  vi.stubGlobal('getRouterParam', () => 'w1')
  vi.stubGlobal('readBody', async (event: any) => event.body)
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
  vi.stubGlobal('workoutRepository', repository)
  return { repository }
})
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'u1' } })
}))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: repository
}))

const analyzed = {
  id: 'w1',
  userId: 'u1',
  notes: 'Tired legs',
  notesUpdatedAt: new Date('2026-03-01T09:00:00Z'),
  aiAnalysisStatus: 'COMPLETED',
  aiAnalyzedAt: new Date('2026-03-01T10:00:00Z')
}

beforeEach(() => {
  vi.clearAllMocks()
  repository.update.mockImplementation(async (_id, data) => ({ ...analyzed, ...data }))
  repository.markAnalysisOutdated.mockResolvedValue(true)
})

const save = (workout: any, notes: string) => {
  repository.getById.mockResolvedValue(workout)
  return (handler as any)({ body: { notes } })
}

it('marks the analysis outdated when a note it read is replaced', async () => {
  const { workout } = await save(analyzed, 'Fresh legs')

  expect(repository.markAnalysisOutdated).toHaveBeenCalledWith('w1', ['COMPLETED'])
  expect(workout.aiAnalysisStatus).toBe('OUTDATED')
})

it('notices an analysis that finished while the note was saved', async () => {
  await save({ ...analyzed, aiAnalysisStatus: 'PROCESSING', aiAnalyzedAt: null }, 'Fresh legs')

  expect(repository.markAnalysisOutdated).toHaveBeenCalled()
})

it('leaves a note that is saved twice during the first analysis to the run', async () => {
  const running = { ...analyzed, aiAnalysisStatus: 'PROCESSING', aiAnalyzedAt: null }
  repository.update.mockResolvedValue(running)
  await save(running, 'Fresh legs')

  expect(repository.markAnalysisOutdated).not.toHaveBeenCalled()
})

it.each([
  ['only the spacing changed', analyzed, 'Tired  legs\n'],
  ['there was no note', { ...analyzed, notes: null }, 'Fresh legs'],
  [
    'the note is newer than the analysis',
    { ...analyzed, notesUpdatedAt: new Date('2026-03-01T11:00:00Z') },
    'Fresh legs'
  ]
])('leaves the analysis alone when %s', async (_name, workout, notes) => {
  await save(workout, notes)

  expect(repository.update).toHaveBeenCalled()
  expect(repository.markAnalysisOutdated).not.toHaveBeenCalled()
})

it('keeps the date of a note that is saved again, so that a later edit still counts', async () => {
  await save(analyzed, 'Tired legs\n')

  expect(repository.update.mock.lastCall![1]).not.toHaveProperty('notesUpdatedAt')
})

describe('next to another save (CW-1460)', () => {
  const changed = Object.assign(new Error('Record not found'), { code: 'P2025' })
  const newer = { ...analyzed, notes: 'Very hard' }

  it('does not put a note back that was replaced since', async () => {
    repository.getById.mockResolvedValueOnce(analyzed).mockResolvedValueOnce(newer)
    repository.update.mockRejectedValueOnce(changed)

    expect(await (handler as any)({ body: { notes: 'Tired legs' } })).toMatchObject({
      workout: { notes: 'Very hard' }
    })
    expect(repository.update).toHaveBeenCalledOnce()
    expect(repository.update.mock.lastCall![2]).toEqual({
      notes: 'Tired legs',
      notesUpdatedAt: analyzed.notesUpdatedAt
    })
  })

  it('compares a new note with the one it replaces', async () => {
    const unread = { ...analyzed, notes: null, aiAnalyzedAt: null }
    repository.getById.mockResolvedValueOnce(unread).mockResolvedValueOnce(newer)
    repository.update.mockRejectedValueOnce(changed)

    const { workout } = await (handler as any)({ body: { notes: 'Fresh legs' } })

    expect(repository.update).toHaveBeenLastCalledWith(
      'w1',
      { notes: 'Fresh legs', notesUpdatedAt: expect.any(Date) },
      { notes: 'Very hard', notesUpdatedAt: newer.notesUpdatedAt }
    )
    expect(workout.aiAnalysisStatus).toBe('OUTDATED')
  })

  it('does not overwrite a newer request that restored the same text', async () => {
    const restored = { ...analyzed, notesUpdatedAt: new Date(Date.now() + 60_000) }
    repository.getById.mockResolvedValueOnce(analyzed).mockResolvedValueOnce(restored)
    repository.update.mockImplementation(async (_id, _data, condition) => {
      if (condition.notesUpdatedAt !== restored.notesUpdatedAt) throw changed
      return restored
    })

    await (handler as any)({ body: { notes: 'Fresh legs' } })

    expect(repository.update).toHaveBeenCalledOnce()
  })

  it('lets the later request win, whichever is saved first (CW-1476)', async () => {
    const fromLaterRequest = { ...newer, notesUpdatedAt: new Date(Date.now() + 60_000) }
    repository.getById.mockResolvedValueOnce(analyzed).mockResolvedValueOnce(fromLaterRequest)
    repository.update.mockRejectedValueOnce(changed)

    expect(await (handler as any)({ body: { notes: 'Felt good' } })).toMatchObject({
      workout: { notes: 'Very hard' }
    })
    expect(repository.update).toHaveBeenCalledOnce()
  })

  it('dates a note with the arrival of its request (CW-1476)', async () => {
    vi.useFakeTimers({ now: new Date('2026-03-02T08:00:00Z'), toFake: ['Date'] })
    repository.getById.mockImplementationOnce(async () => {
      vi.setSystemTime(new Date('2026-03-02T08:00:05Z'))
      return analyzed
    })
    await (handler as any)({ body: { notes: 'Fresh legs' } })
    vi.useRealTimers()

    expect(repository.update.mock.lastCall![1].notesUpdatedAt).toEqual(
      new Date('2026-03-02T08:00:00Z')
    )
  })
})
