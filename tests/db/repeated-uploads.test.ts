import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { recalculateFitness } from '../../cli/backfill/fitness'
import { restoreRun } from '../../cli/backfill/hidden-duplicates'
import { readUndoFile, UndoFile } from '../../cli/backfill/hidden-duplicates-undo'
import { findRepeatedUploads, hideRepeatedUploads } from '../../cli/backfill/repeated-uploads'
import { prisma } from '../../server/utils/db'
import { attachStreamsToWorkouts } from '../../server/utils/repositories/workoutStreamRepository'
import { attachRecordingSizes } from '../../server/utils/repeated-uploads'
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
