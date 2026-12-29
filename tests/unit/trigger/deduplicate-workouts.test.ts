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
  queryRaw: vi.fn(),
  isOn: vi.fn()
}))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../trigger/queues', () => ({ userDeduplicationQueue: {} }))
vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (config: any) => config,
  logger: { log: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../server/utils/db', () => ({ prisma: { $queryRaw: mocks.queryRaw } }))
vi.mock('../../../server/utils/ingestion-settings', () => ({
  shouldAutoDeduplicateWorkoutsAfterIngestion: mocks.isOn
}))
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
it('only looks for workouts to analyze when deduplication is off', async () => {
  mocks.analyze.mockResolvedValueOnce({ enabled: true, queued: 1 })
  expect(await run({ analysisOnly: true })).toMatchObject({ success: true, workoutsDeleted: 0 })
  expect(mocks.analyze).toHaveBeenCalledExactlyOnceWith('user')
  expect(mocks.split).not.toHaveBeenCalled()
  expect(mocks.merge).not.toHaveBeenCalled()
})
it.each([
  ['merges nothing after an import when the athlete switched it off meanwhile', false, 0],
  ['merges after an import while it is on', true, 3]
])('%s', async (_name, isOn, merges) => {
  mocks.isOn.mockResolvedValue(isOn)
  mocks.merge.mockResolvedValue({ deletedCount: 1, keptCount: 1 })
  await run({ automatic: true })
  expect(mocks.merge).toHaveBeenCalledTimes(merges)
  expect(mocks.analyze).toHaveBeenCalledExactlyOnceWith('user')
})
it('merges what the athlete picked, also with the automatic merging off', async () => {
  mocks.isOn.mockResolvedValue(false)
  mocks.merge.mockResolvedValue({ deletedCount: 1, keptCount: 1 })
  await run({ targetBestWorkoutIds: ['b'] })
  expect(mocks.merge).toHaveBeenCalledTimes(1)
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

it('reads the recordings only of workouts that have to be merged (CW-1373, CW-1380)', async () => {
  const rows = ['a', 'b', 'other'].map((id) => ({ id, source: 'fit_file', date: new Date() }))
  mocks.getForUser.mockResolvedValue(rows)
  const size = { heartRate: 60, power: 0, track: 60, time: 60 }
  mocks.queryRaw.mockResolvedValue([{ workoutId: 'b', ...size }])
  mocks.groups.mockReturnValue([])
  await run({ dryRun: true })
  expect(mocks.queryRaw).not.toHaveBeenCalled()

  const group = { bestWorkoutId: 'a', toDelete: ['b'], workouts: rows.slice(0, 2) }
  const byRecording = { ...group, bestWorkoutId: 'b', toDelete: ['a'] }
  mocks.groups.mockReturnValueOnce([group]).mockReturnValueOnce([byRecording])
  mocks.merge.mockResolvedValue({ deletedCount: 1, keptCount: 1 })
  await run()
  expect(mocks.groups.mock.lastCall![0].map((w: any) => w.recording)).toEqual([
    { heartRate: 0, power: 0, track: 0, time: 0 },
    size,
    undefined
  ])
  expect(mocks.merge).toHaveBeenCalledExactlyOnceWith(byRecording)
})
it('reads the recordings also of workouts that only the sizes bring into a group (CW-1541)', async () => {
  const rows = ['a', 'b', 'other'].map((id) => ({ id, source: 'fit_file', date: new Date() }))
  mocks.getForUser.mockResolvedValue(rows)
  mocks.queryRaw.mockResolvedValue([])
  const first = { bestWorkoutId: 'a', toDelete: ['b'], workouts: rows.slice(0, 2) }
  const second = { bestWorkoutId: 'b', toDelete: ['other'], workouts: rows.slice(1) }
  mocks.groups.mockReset().mockReturnValueOnce([first]).mockReturnValue([second])
  await run()
  expect(mocks.groups).toHaveBeenCalledTimes(3)
  expect(mocks.groups.mock.lastCall![0].every((w: any) => w.recording)).toBe(true)
})

it('compares visible workouts once more only when they are recent (CW-1389)', async () => {
  await run()
  const { compareAgainSince } = mocks.groups.mock.calls[0]![1]
  const days = (Date.now() - compareAgainSince.getTime()) / (24 * 60 * 60 * 1000)
  expect(days).toBeCloseTo(30, 1)
})
it.each([
  ['after an import', { automatic: true }, true],
  ['when the athlete asks', {}, false],
  ['when the athlete reviews', { dryRun: true }, false]
])('leaves settled older workouts alone only %s (CW-1541)', async (_name, payload, expected) => {
  mocks.isOn.mockResolvedValue(true)
  await run(payload)
  expect(mocks.groups.mock.calls[0]![1].leaveSettled).toBe(expected)
})

it('merges only groups with exactly the members the athlete reviewed (CW-1441)', async () => {
  const row = (id: string, duplicateOf: string | null = null) => ({
    id,
    source: 'strava',
    date: new Date('2026-01-01'),
    isDuplicate: Boolean(duplicateOf),
    duplicateOf
  })
  const groupOf = (...ids: string[]) => ({
    bestWorkoutId: ids[0],
    toDelete: ids.slice(1),
    workouts: ids.map((id) => row(id))
  })
  const same = groupOf('a', 'a2')
  mocks.getForUser.mockResolvedValue([row('d'), row('d2', 'd')])
  mocks.groups.mockReturnValue([same, groupOf('b', 'b2', 'new'), groupOf('other', 'other2')])
  mocks.merge.mockResolvedValue({ deletedCount: 1, keptCount: 1 })

  const result = await run({
    reviewedGroups: [
      { bestWorkoutId: 'a', workoutIds: ['a2', 'a'] },
      { bestWorkoutId: 'b', workoutIds: ['b', 'b2'] },
      // Another workout is the one to keep now, or the group is gone
      { bestWorkoutId: 'other2', workoutIds: ['other', 'other2'] },
      { bestWorkoutId: 'gone', workoutIds: ['gone', 'gone2'] },
      // Merged by another run in the meantime
      { bestWorkoutId: 'd', workoutIds: ['d', 'd2'] }
    ]
  })
  expect(mocks.merge).toHaveBeenCalledExactlyOnceWith(same)
  expect(result).toMatchObject({ groupsSkipped: 3, workoutsDeleted: 1, workoutsKept: 1 })
  expect(result.skippedBestWorkoutIds).toEqual(['b', 'other2', 'gone'])
})

it('identifies a reviewed group skipped while merging', async () => {
  mocks.merge
    .mockResolvedValueOnce({ deletedCount: 1, keptCount: 1 })
    .mockResolvedValueOnce({ skipped: true, deletedCount: 0, keptCount: 0 })
  const result = await run({
    reviewedGroups: ['a', 'b'].map((id) => ({ bestWorkoutId: id, workoutIds: [id] }))
  })
  expect(result).toMatchObject({ groupsSkipped: 1, skippedBestWorkoutIds: ['b'] })
})
