import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { recalculateFitness } from '../../cli/backfill/fitness'
import { restoreRun } from '../../cli/backfill/hidden-duplicates'
import { readUndoFile, UndoFile } from '../../cli/backfill/hidden-duplicates-undo'
import {
  findDoubledWorkouts,
  findRepeatedUploads,
  hideRepeatedUploads
} from '../../cli/backfill/repeated-uploads'
import { prisma } from '../../server/utils/db'
import { attachStreamsToWorkouts } from '../../server/utils/repositories/workoutStreamRepository'
import { attachRecordingSizes } from '../../server/utils/repeated-uploads'
import { loadWorkoutsToDeduplicate } from '../../server/utils/workouts-to-deduplicate'
import {
  DEDUPLICATE_WORKOUT_SELECT,
  deduplicationService
} from '../../server/utils/services/deduplicationService'

const userId = 'repeated-uploads-user'
const db = prisma as any
const folder = mkdtempSync(join(tmpdir(), 'uploads-'))
let run = 0

const upload = (id: string, extra: object = {}) =>
  prisma.workout.create({
    data: {
      id,
      userId,
      source: 'fit_file',
      externalId: id,
      type: 'Walking',
      title: `Walk ${id}`,
      date: new Date('2026-11-01T08:00:00Z'),
      durationSec: 1800,
      distanceMeters: 2500.4,
      tss: 20,
      ...extra
    }
  })
const snapshot = () =>
  prisma.workout.findMany({
    where: { userId },
    select: {
      id: true,
      isDuplicate: true,
      duplicateOf: true,
      averageHr: true,
      tss: true,
      ctl: true,
      atl: true,
      completenessScore: true,
      plannedWorkoutId: true
    },
    orderBy: { id: 'asc' }
  })
const visible = async () => (await snapshot()).filter((w) => !w.isDuplicate).map((w) => w.id)
const addSamples = (workoutId: string, data: object) =>
  prisma.workoutStreamV2.create({ data: { workoutId, ...data } })
const addStream = (workoutId: string, lat: number[] = []) =>
  addSamples(workoutId, { time: [0, 1], heartrate: [100, 101], lat, lng: lat })
/** What the deduplication after the next sync would change. */
const findLaterGroups = async () => {
  const workouts = await prisma.workout.findMany({
    where: { userId },
    select: DEDUPLICATE_WORKOUT_SELECT,
    orderBy: { id: 'desc' }
  })
  return deduplicationService.findDuplicateGroups(
    await attachRecordingSizes(
      prisma,
      await attachStreamsToWorkouts(workouts, { fields: [] }),
      workouts.map((w) => w.id)
    )
  )
}
const newUndoFile = () => new UndoFile(join(folder, `${++run}.jsonl`), false)
const hide = async () => {
  const undo = newUndoFile()
  const { groups } = await findRepeatedUploads(db, userId)
  return { result: await hideRepeatedUploads(db, userId, groups, undo), undo }
}

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.user.create({ data: { id: userId, email: 'uploads@example.test' } })
})
afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: userId } })
  rmSync(folder, { recursive: true })
})

describe('repeated uploads (CW-1367)', () => {
  it('keeps one of the copies, corrects fitness, and can be undone', async () => {
    await upload('a')
    await upload('b', { averageHr: 110 })
    await upload('c')
    await upload('later', { date: new Date('2026-11-02T08:00:00Z') })
    await recalculateFitness(userId, { save: () => {} }, { allowImplausible: true })
    const before = await snapshot()

    const { result, undo } = await hide()
    expect(result).toEqual({ hidden: 2, skipped: 0, failed: 0, loadsFailed: false })
    const after = await snapshot()
    const [kept] = after.filter((w) => !w.isDuplicate)
    expect(await visible()).toEqual([kept!.id, 'later'])
    expect(kept!.averageHr).toBe(110)
    expect(after.filter((w) => w.duplicateOf === kept!.id)).toHaveLength(2)
    const ctl = (rows: typeof before) => rows.find((w) => w.id === 'later')!.ctl!
    expect(ctl(after)).toBeLessThan(ctl(before) * 0.7)
    expect((await findRepeatedUploads(db, userId)).groups).toEqual([])

    expect(await restoreRun(db, readUndoFile(undo.path).steps, true)).toBe(true)
    expect(await snapshot()).toEqual(before)
  })

  it.each([
    ['another distance', { distanceMeters: 2600 }],
    ['another heart rate', { averageHr: 150 }],
    ['another start', { date: new Date('2026-11-01T08:00:01Z') }],
    ['another source', { source: 'garmin' }],
    ['a separation by the athlete', { separatedFromIds: ['a'] }]
  ])('leaves a workout with %s alone', async (_name, extra) => {
    await upload('a', { averageHr: 110 })
    await upload('b', { averageHr: 110, ...extra })
    expect((await findRepeatedUploads(db, userId)).groups).toEqual([])
  })

  it.each(['a', 'b', 'c'])('keeps the one with a GPS track (%s), also later', async (id) => {
    await upload('a', { averageHr: 110 })
    await upload('b', { averageHr: 110, calories: 200, elevationGain: 30 })
    await upload('c', { averageHr: 110 })
    for (const other of ['a', 'b', 'c']) await addStream(other, other === id ? [47.5, 47.6] : [])
    expect((await hide()).result.hidden).toBe(2)
    expect(await visible()).toEqual([id])
    expect(await findLaterGroups()).toEqual([])
  })

  it('keeps the corrected one also after a later deduplication', async () => {
    await upload('a', { type: 'Ride', averageWatts: 150, averageHr: 110 })
    await upload('b', { averageWatts: 150, manuallyEditedFields: ['type'] })
    await hide()
    expect(await visible()).toEqual(['b'])
    expect(await findLaterGroups()).toEqual([])
  })

  it('keeps the full recording and not one with a single sample', async () => {
    await upload('a', { averageHr: 110 })
    await upload('b')
    await upload('c', { averageHr: 110, manuallyEditedFields: ['title'] })
    await addSamples('a', { time: [0], heartrate: [110] })
    await addSamples('b', { time: [0, 1, 2], heartrate: [109, 110, 111] })
    await addSamples('c', { time: [0], heartrate: [110] })
    const { groups } = await findRepeatedUploads(db, userId)
    expect(groups.map((g) => [g.bestWorkoutId, g.toDelete])).toEqual([['c', ['a']]])

    await prisma.workout.update({ where: { id: 'c' }, data: { manuallyEditedFields: [] } })
    expect((await hide()).result.hidden).toBe(2)
    expect(await visible()).toEqual(['b'])
    expect(await findLaterGroups()).toEqual([])
  })

  it('does not take filled gaps for heart rate', async () => {
    await upload('a', { averageHr: 110 })
    await upload('b')
    await addSamples('a', { time: [0, 1, 2], heartrate: [109, 110, 111] })
    await addSamples('b', { time: [0, 1, 2], heartrate: [0, 0, 90], lat: [47, 48], lng: [19, 19] })
    expect((await findRepeatedUploads(db, userId)).groups).toEqual([])
    // The deduplication shows one of them, and not the one without the heart rate
    expect((await findLaterGroups()).map((g) => g.bestWorkoutId)).toEqual(['a'])
  })

  it('shows the variant with the GPS track after a later deduplication', async () => {
    for (const id of ['a', 'b']) {
      await upload(id, { averageHr: 110, calories: 100, elevationGain: 30, averageSpeed: 1 })
      await addStream(id)
    }
    for (const id of ['c', 'd']) await upload(id, { averageHr: 110, calories: 150 })
    await addStream('c')
    await addStream('d', [47.5, 47.6])
    expect((await hide()).result.hidden).toBe(2)
    const [group, ...others] = await findLaterGroups()
    expect(group!.bestWorkoutId).toBe('d')
    expect(others).toEqual([])
    await deduplicationService.mergeDuplicateGroup(group!)
    expect(await visible()).toEqual(['d'])
  })

  it('keeps a copy with heart rate beside one with only a GPS track', async () => {
    await upload('a', { averageHr: 110 })
    await upload('b')
    await addStream('a')
    await addSamples('b', { time: [0, 1], lat: [47.5, 47.6], lng: [19, 19] })
    expect((await findRepeatedUploads(db, userId)).groups).toEqual([])
  })

  it('keeps one upload of each variant', async () => {
    for (const id of ['a', 'b', 'c']) await upload(id, { calories: 100 })
    for (const id of ['d', 'e', 'f']) await upload(id, { calories: 150 })
    expect((await findRepeatedUploads(db, userId)).kept).toBe(0)
    expect((await hide()).result.hidden).toBe(4)
    const kept = await prisma.workout.findMany({ where: { userId, isDuplicate: false } })
    expect(kept.map((w) => w.calories).sort()).toEqual([100, 150])
    expect(await findRepeatedUploads(db, userId)).toEqual({ groups: [], kept: 2 })
  })

  describe('of several sources (CW-1409)', () => {
    /** Two visible workouts, kept apart by a copy that resembles only one of them. */
    const addDoubled = async (fit: object = {}) => {
      const hike = { type: 'Hike', durationSec: 8000 }
      await upload('fit', { ...hike, averageHr: 120, title: 'Hike fit', ...fit })
      await upload('garmin', { ...hike, source: 'garmin', title: 'Garmin' })
      await upload('copy', {
        title: 'Hike fit',
        type: 'Run',
        durationSec: 7000,
        isDuplicate: true,
        duplicateOf: 'fit',
        date: new Date('2026-11-01T08:00:10Z')
      })
      await recalculateFitness(userId, { save: () => {} }, { allowImplausible: true })
    }
    const everything = async () => ({
      workouts: await snapshot(),
      streams: await prisma.workoutStreamV2.findMany({
        where: { workout: { userId } },
        select: { workoutId: true, heartrate: true, lat: true },
        orderBy: { workoutId: 'asc' }
      })
    })

    it('merges older ones that have copies, and can be undone', async () => {
      await addDoubled()
      await addStream('garmin', [47.5, 47.6])
      await upload('later', { date: new Date('2026-11-02T08:00:00Z') })
      await recalculateFitness(userId, { save: () => {} }, { allowImplausible: true })
      const before = await everything()
      const { groups, kept } = await findDoubledWorkouts(db, userId)
      expect(groups.map((group) => group.workouts.map((w) => w.id).sort())).toEqual([
        ['fit', 'garmin']
      ])
      expect(kept).toBe(0)

      const undo = newUndoFile()
      expect(await hideRepeatedUploads(db, userId, groups, undo)).toMatchObject({ hidden: 1 })
      expect(await visible()).toHaveLength(2)
      expect((await findDoubledWorkouts(db, userId)).groups).toEqual([])
      expect(await restoreRun(db, readUndoFile(undo.path).steps, true)).toBe(true)
      expect(await everything()).toEqual(before)
    })

    it('recalculates fitness from the day of the earliest one, also when it is hidden', async () => {
      await upload('earlier', { type: 'Swim', date: new Date('2026-10-31T08:00:00Z') })
      await upload('garmin', { source: 'garmin', date: new Date('2026-10-31T23:58:00Z') })
      await upload('fit', { date: new Date('2026-11-01T00:03:00Z') })
      await recalculateFitness(userId, { save: () => {} }, { allowImplausible: true })
      const workouts = await prisma.workout.findMany({
        where: { id: { in: ['fit', 'garmin'] } },
        orderBy: { id: 'asc' }
      })
      const group = { workouts, bestWorkoutId: 'fit', toDelete: ['garmin'] }
      await hideRepeatedUploads(db, userId, [group], newUndoFile())
      const repaired = await snapshot()
      const { changed } = await recalculateFitness(
        userId,
        { save: () => {} },
        { allowImplausible: true }
      )
      expect(changed).toBe(0)
      expect(await snapshot()).toEqual(repaired)
    })

    it('leaves one alone that the athlete wrote about', async () => {
      await addDoubled()
      const { groups } = await findDoubledWorkouts(db, userId)
      // Both, because the deduplication prefers one with more in it
      const ids = groups[0]!.workouts.map((w) => w.id)
      await prisma.workout.updateMany({ where: { id: { in: ids } }, data: { notes: 'Too much' } })
      expect(await findDoubledWorkouts(db, userId)).toEqual({ groups: [], kept: 2 })
    })

    it('leaves both when each has a part of the recording that the other lacks', async () => {
      await addDoubled()
      await addSamples('fit', { time: [0, 1], heartrate: [120, 121] })
      await addSamples('garmin', { time: [0, 1], watts: [200, 210] })
      expect(await findDoubledWorkouts(db, userId)).toEqual({ groups: [], kept: 2 })
    })

    it('skips a pair that changed since it was read', async () => {
      await addDoubled()
      const { groups } = await findDoubledWorkouts(db, userId)
      await prisma.workout.update({ where: { id: 'fit' }, data: { title: 'Mine' } })
      const result = await hideRepeatedUploads(db, userId, groups, newUndoFile())
      expect(result).toMatchObject({ hidden: 0, skipped: 1 })
    })
  })

  it('loads what Garmin says about multisport activities (CW-1541)', async () => {
    const garmin = { source: 'garmin' }
    await upload('part', { ...garmin, rawJson: { parentSummaryId: 'whole', more: 1 } })
    await upload('whole', { ...garmin, rawJson: { isParent: true } })
    await upload('single', { ...garmin, rawJson: { isParent: false } })
    const rows: any[] = await loadWorkoutsToDeduplicate(db, userId)
    expect(Object.fromEntries(rows.map((w) => [w.id, w.rawJson]))).toEqual({
      part: { parentSummaryId: 'whole', isParent: false },
      whole: { parentSummaryId: null, isParent: true },
      single: undefined
    })
  })

  it('keeps the ones that the athlete corrected', async () => {
    await upload('a', { averageHr: 110 })
    await upload('b', { manuallyEditedFields: ['title'] })
    await upload('c', { manuallyEditedFields: ['title'] })
    expect((await hide()).result.hidden).toBe(1)
    expect(await visible()).toEqual(['b', 'c'])
  })

  it('hides the others when the athlete corrected or wrote about one', async () => {
    await upload('a', { averageHr: 110 })
    await upload('b', { averageHr: 110 })
    await upload('c', { distanceMeters: 3000, manuallyEditedFields: ['distanceMeters'] })
    expect((await hide()).result.hidden).toBe(2)
    expect(await visible()).toEqual(['c'])

    await upload('d', { date: new Date('2026-11-03T08:00:00Z'), averageHr: 110 })
    await upload('e', { date: new Date('2026-11-03T08:00:00Z'), feedback: 'Too much' })
    await hide()
    expect(await visible()).toEqual(['c', 'e'])
  })

  it.each([
    ['link', { isDuplicate: true, duplicateOf: 'a' }],
    ['title', { title: 'Mine', manuallyEditedFields: ['title'] }]
  ])('skips a group with another %s since it was read', async (_name, data) => {
    await upload('a')
    await upload('b')
    const { groups } = await findRepeatedUploads(db, userId)
    await prisma.workout.update({ where: { id: 'b' }, data })
    const result = await hideRepeatedUploads(db, userId, groups, newUndoFile())
    expect(result).toMatchObject({ hidden: 0, skipped: 1 })
  })
})
