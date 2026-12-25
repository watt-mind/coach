import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { recalculateFitness } from '../../cli/backfill/fitness'
import { restoreRun } from '../../cli/backfill/hidden-duplicates'
import { readUndoFile, UndoFile } from '../../cli/backfill/hidden-duplicates-undo'
import { findRepeatedUploads, hideRepeatedUploads } from '../../cli/backfill/repeated-uploads'
import { prisma } from '../../server/utils/db'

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
