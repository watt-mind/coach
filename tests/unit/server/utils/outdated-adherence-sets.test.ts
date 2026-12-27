import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  discardAdherenceIfSetsChanged,
  readRecordedSets
} from '../../../../server/utils/outdated-adherence'

const { findMany, deleteMany } = vi.hoisted(() => ({ findMany: vi.fn(), deleteMany: vi.fn() }))
vi.mock('../../../../server/utils/db', () => ({
  prisma: { workoutExercise: { findMany }, planAdherence: { deleteMany } }
}))

const { markAnalysisOutdated } = vi.hoisted(() => ({ markAnalysisOutdated: vi.fn() }))
vi.mock('../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { markAnalysisOutdated }
}))

const stored = (set: Record<string, any>) => [
  {
    exerciseId: 'squat',
    supersetId: null,
    sets: [{ type: 'NORMAL', reps: 5, weight: 80, weightUnit: 'kg', rpe: null, ...set }]
  }
]
const workout = { id: 'w', plannedWorkoutId: 'p' }

describe('adherence after an import of recorded sets', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([{ weight: 60 }, { reps: 3 }, { type: 'WARMUP' }])(
    'discards the comparison when a set changes: %o',
    async (change) => {
      findMany.mockResolvedValueOnce(stored({})).mockResolvedValueOnce(stored(change))
      await discardAdherenceIfSetsChanged(await readRecordedSets('w'), workout)
      expect(deleteMany).toHaveBeenCalledWith({ where: { workoutId: 'w' } })
    }
  )

  it('keeps it for the same sets, also a weight of 0 that was stored as none', async () => {
    findMany
      .mockResolvedValueOnce(stored({ weight: null }))
      .mockResolvedValueOnce(stored({ weight: 0 }))
    await discardAdherenceIfSetsChanged(await readRecordedSets('w'), workout)
    expect(deleteMany).not.toHaveBeenCalled()
  })
})

it.each(['p', null])(
  'retires strength scores after a corrected set, with plan %s',
  async (plannedWorkoutId) => {
    markAnalysisOutdated.mockClear()
    findMany.mockResolvedValueOnce(stored({})).mockResolvedValueOnce(stored({ reps: 10 }))
    const analyzed = {
      id: 'w',
      plannedWorkoutId,
      aiAnalysisStatus: 'COMPLETED',
      aiAnalyzedAt: new Date()
    }
    // The import holds the row until it commits, so the scores must go in the same transaction
    const tx = { workoutExercise: { findMany }, planAdherence: { deleteMany } } as any
    await discardAdherenceIfSetsChanged(await readRecordedSets('w'), analyzed, tx)
    expect(markAnalysisOutdated).toHaveBeenCalledWith('w', undefined, tx)
  }
)
