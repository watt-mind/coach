import { beforeEach, expect, it, vi } from 'vitest'
import {
  DEDUPLICATE_WORKOUT_SELECT,
  deduplicateWorkoutsTask
} from '../../../trigger/deduplicate-workouts'
const mocks = vi.hoisted(() => ({
  groups: vi.fn(),
  merge: vi.fn(),
  split: vi.fn(),
  analyze: vi.fn(),
  getForUser: vi.fn(),
  queryRaw: vi.fn()
}))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../trigger/queues', () => ({ userDeduplicationQueue: {} }))
vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (config: any) => config,
  logger: { log: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../server/utils/db', () => ({ prisma: { $queryRaw: mocks.queryRaw } }))
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: mocks.getForUser }
}))
vi.mock('../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamsToWorkouts: async (rows: any) => rows
}))
vi.mock('../../../server/utils/calculate-workout-stress', () => ({
  recalculateStressAfterDate: vi.fn()
}))
vi.mock('../../../server/utils/workout-analysis-enqueue', () => ({
  enqueueAutomaticWorkoutAnalysesForUser: mocks.analyze
}))
vi.mock('../../../server/utils/services/garminService', () => ({
  GarminService: { splitWholeFiles: mocks.split }
}))
vi.mock('../../../server/utils/services/deduplicationService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/services/deduplicationService')>()),
  deduplicationService: {
    findDuplicateGroups: mocks.groups,
    mergeDuplicateGroup: mocks.merge,
    findProposedLink: vi.fn()
  }
}))
const groups = ['a', 'b', 'c'].map((id) => ({
  bestWorkoutId: id,
  workouts: [{ id, plannedWorkoutId: 'plan', date: '2026-01-01' }],
  toDelete: []
}))
const run = (payload = {}, attempt = 3) =>
  (deduplicateWorkoutsTask as any).run(
    { userId: 'user', ...payload },
    { ctx: { attempt: { number: attempt }, run: { maxAttempts: 3 } } }
  )
beforeEach(() => {
  vi.clearAllMocks()
  mocks.groups.mockReturnValue(groups)
  mocks.getForUser.mockResolvedValue([])
  mocks.queryRaw.mockResolvedValue([])
})
it.each([true, false])('returns zero for empty groups (dryRun=%s)', async (dryRun) => {
  mocks.groups.mockReturnValue([])
  expect(await run({ dryRun })).toMatchObject({
    groupsSkipped: 0,
    workoutsDeleted: 0,
    workoutsKept: 0
  })
})
it('splits Garmin files before looking for duplicates, but not in a dry run (CW-1178)', async () => {
  await run({ dryRun: true })
  expect(mocks.split).not.toHaveBeenCalled()
  mocks.groups.mockClear().mockReturnValue([])
  await run()
  expect(mocks.split).toHaveBeenCalledWith('user')
  expect(mocks.split.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.groups.mock.invocationCallOrder[0]!
  )
})
it('reports zero for a dry scan without merging', async () => {
  expect(await run({ dryRun: true })).toMatchObject({ groupsSkipped: 0 })
  expect(mocks.merge).not.toHaveBeenCalled()
})
it.each([0, 1, 3])('preserves totals and continues after %s skipped groups', async (skips) => {
  mocks.merge.mockImplementation(async () =>
    mocks.merge.mock.calls.length <= skips
      ? { skipped: true, deletedCount: 0, keptCount: 0 }
      : { deletedCount: 2, keptCount: 1 }
  )
  expect(await run()).toMatchObject({
    groupsSkipped: skips,
    workoutsDeleted: (3 - skips) * 2,
    workoutsKept: 3 - skips
  })
  expect(mocks.merge).toHaveBeenCalledTimes(3)
})
it('does not count excluded targets as skipped', async () => {
  mocks.merge.mockResolvedValue({ deletedCount: 2, keptCount: 1 })
  expect(await run({ targetBestWorkoutIds: ['b'] })).toMatchObject({
    groupsSkipped: 0,
    workoutsDeleted: 2,
    workoutsKept: 1
  })
  expect(mocks.merge).toHaveBeenCalledExactlyOnceWith(groups[1])
})
it('still scans for workouts to analyze when it fails', async () => {
  mocks.merge.mockRejectedValue(new Error('merge failed'))
  mocks.analyze.mockRejectedValueOnce(new Error('scan failed'))
  await expect(run()).rejects.toThrow('merge failed')
  expect(mocks.analyze).toHaveBeenCalledExactlyOnceWith('user')
})
it('leaves the scan to the next attempt when there is one', async () => {
  mocks.merge.mockRejectedValue(new Error('merge failed'))
  await expect(run({}, 1)).rejects.toThrow('merge failed')
  expect(mocks.analyze).not.toHaveBeenCalled()
})
it('does not scan after a failed dry run, or twice when the scan itself fails', async () => {
  mocks.groups.mockImplementationOnce(() => {
    throw new Error('grouping failed')
  })
  await expect(run({ dryRun: true })).rejects.toThrow('grouping failed')
  expect(mocks.analyze).not.toHaveBeenCalled()

  mocks.groups.mockReturnValue([])
  mocks.analyze.mockRejectedValueOnce(new Error('scan failed'))
  await expect(run()).rejects.toThrow('scan failed')
  expect(mocks.analyze).toHaveBeenCalledOnce()
})

it('uses DEDUPLICATE_WORKOUT_SELECT without large blobs and hydrates Garmin parentSummaryId', async () => {
  mocks.getForUser.mockResolvedValueOnce([
    { id: 'w-garmin', source: 'garmin', date: new Date('2026-01-01T10:00:00Z') },
    { id: 'w-strava', source: 'strava', date: new Date('2026-01-01T10:00:00Z') }
  ])
  mocks.queryRaw.mockResolvedValueOnce([{ id: 'w-garmin', parentSummaryId: 'garmin-parent-1' }])
  mocks.groups.mockReturnValueOnce([])

  await run({ dryRun: true })

  expect(mocks.getForUser).toHaveBeenCalledWith('user', {
    includeDuplicates: true,
    orderBy: { date: 'desc' },
    select: DEDUPLICATE_WORKOUT_SELECT
  })
  expect((DEDUPLICATE_WORKOUT_SELECT as Record<string, unknown>).rawJson).toBeUndefined()
  expect((DEDUPLICATE_WORKOUT_SELECT as Record<string, unknown>).aiAnalysis).toBeUndefined()
  expect((DEDUPLICATE_WORKOUT_SELECT as Record<string, unknown>).aiAnalysisJson).toBeUndefined()

  const passedWorkouts = mocks.groups.mock.calls[0]![0]
  expect(passedWorkouts[0].rawJson).toEqual({ parentSummaryId: 'garmin-parent-1' })
  expect(passedWorkouts[1].rawJson).toBeUndefined()
})

it('tells the deduplication how much repeated uploads recorded (CW-1373)', async () => {
  const upload = { source: 'fit_file', date: new Date('2026-01-01T10:00:00Z'), durationSec: 60 }
  const rows = ['a', 'b'].map((id) => ({ ...upload, id }))
  mocks.getForUser.mockResolvedValueOnce([...rows, { ...upload, id: 'other', durationSec: 61 }])
  const size = { heartRate: 60, power: 0, track: 60, time: 60 }
  mocks.queryRaw.mockResolvedValueOnce([{ workoutId: 'b', ...size }])
  mocks.groups.mockReturnValue([])
  await run({ dryRun: true })
  expect(mocks.groups.mock.calls[0]![0].map((w: any) => w.recording)).toEqual([
    { heartRate: 0, power: 0, track: 0, time: 0 },
    size,
    undefined
  ])
})
