import { beforeEach, expect, it, vi } from 'vitest'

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
  repository.update.mockImplementation(async (_id, _user, data) => ({ ...analyzed, ...data }))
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

  expect(repository.update.mock.lastCall!.at(-1)).not.toHaveProperty('notesUpdatedAt')
})
