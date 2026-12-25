import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  findImpossibleLoads,
  readUndoFile,
  recalculateImpossibleLoads,
  restoreLoads
} from '../../cli/backfill/impossible-loads'
import { prisma } from '../../server/utils/db'

const userId = 'impossible-loads-user'
const db = prisma as any
const folder = mkdtempSync(join(tmpdir(), 'loads-'))
let run = 0

const addRun = (id: string, day: number, tss: number, extra: object = {}) =>
  prisma.workout.create({
    data: {
      id,
      userId,
      source: 'garmin',
      externalId: id,
      type: 'Run',
      title: 'Run',
      date: new Date(Date.UTC(2026, 10, day, 8)),
      durationSec: 3600,
      averageHr: 140,
      tss,
      ...extra
    }
  })

const loads = async () =>
  Object.fromEntries(
    (await prisma.workout.findMany({ where: { userId }, select: { id: true, tss: true } })).map(
      (w) => [w.id, w.tss]
    )
  )
const lastFitness = async () =>
  (await prisma.workout.findUniqueOrThrow({ where: { id: 'normal' } })).ctl!
const fitness = () =>
  prisma.workout.findMany({
    where: { userId, isDuplicate: false },
    select: { id: true, ctl: true, atl: true },
    orderBy: { date: 'asc' }
  })

describe('recalculation of impossible loads (CW-1352)', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.user.create({
      data: { id: userId, email: 'loads@example.test', maxHr: 190, restingHr: 50 }
    })
    await addRun('high', 1, 2000)
    await addRun('higher', 2, 3000)
    await addRun('long', 3, 550, { durationSec: 4 * 3600 })
    await addRun('typed', 4, 2000, { manuallyEditedFields: ['tss'] })
    await addRun('provider', 5, 2000, { source: 'intervals' })
    await addRun('hidden', 6, 2000, { isDuplicate: true })
    await addRun('normal', 7, 60)
  })

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: userId } })
    rmSync(folder, { recursive: true })
  })

  const apply = async (minLoad = 500, meanwhile?: () => Promise<unknown>) => {
    const undoPath = join(folder, `${++run}.jsonl`)
    const found = await findImpossibleLoads(db, userId, minLoad)
    await meanwhile?.()
    const result = await recalculateImpossibleLoads(db, userId, found, {
      undoPath,
      isProd: false
    })
    return { result, undo: readUndoFile(undoPath) }
  }

  it('finds only visible loads that nobody can reach, without entered or provider ones', async () => {
    const ids = async (minLoad: number) =>
      (await findImpossibleLoads(db, userId, minLoad)).map((w) => w.id)
    expect(await ids(500)).toEqual(['high', 'higher'])
    expect(await ids(2500)).toEqual(['higher'])
  })

  it('changes only those, and fitness with them', async () => {
    const before = await loads()
    const { result } = await apply()
    expect(result).toEqual({
      changed: 2,
      stillImpossible: 0,
      skipped: 0,
      failed: 0,
      fitnessFailed: false
    })

    const after = await loads()
    expect(after.high).toBeLessThan(100)
    expect(after.higher).toBeLessThan(100)
    expect(after).toEqual({ ...before, high: after.high, higher: after.higher })
    expect(await findImpossibleLoads(db, userId, 500)).toEqual([])
  })

  it('puts the old loads and fitness back', async () => {
    const before = await loads()
    const { undo } = await apply()
    const lowered = await lastFitness()

    expect((await restoreLoads(db, userId, undo.lines, { apply: false })).restored).toBe(2)
    expect((await loads()).high).not.toBe(2000)

    const restored = await restoreLoads(db, userId, undo.lines, { apply: true })
    expect(restored).toMatchObject({ restored: 2, already: 0, changedSince: 0 })
    expect(await loads()).toEqual(before)
    expect(await lastFitness()).toBeGreaterThan(lowered)
    expect((await restoreLoads(db, userId, undo.lines, { apply: true })).already).toBe(2)
  })

  it('leaves a load alone that changed after the run', async () => {
    const { undo } = await apply()
    await prisma.workout.update({ where: { id: 'high' }, data: { tss: 77 } })
    const restored = await restoreLoads(db, userId, undo.lines, { apply: true })
    expect(restored).toMatchObject({ restored: 1, already: 0, changedSince: 1 })
    expect((await loads()).high).toBe(77)
  })
  it('corrects fitness that an interrupted run or restore left out of date', async () => {
    const { undo } = await apply()
    const low = await fitness()
    await restoreLoads(db, userId, undo.lines, { apply: true })
    const high = await fitness()

    // The run stopped after the first workout, or after the last one
    for (const done of [undo.lines.slice(0, 1), undo.lines]) {
      await restoreLoads(db, userId, undo.lines, { apply: true })
      for (const { id, after } of done) {
        await prisma.workout.update({ where: { id }, data: after! })
      }
      await apply()
      expect(await fitness()).toEqual(low)
    }

    // The restore stopped after the first workout
    const [first] = undo.lines
    await prisma.workout.update({ where: { id: first!.id }, data: first!.before })
    await restoreLoads(db, userId, undo.lines, { apply: true })
    expect(await fitness()).toEqual(high)
  })

  it('skips a load that changed after the list was read', async () => {
    const { result, undo } = await apply(500, () =>
      prisma.workout.update({
        where: { id: 'high' },
        data: { tss: 77, manuallyEditedFields: ['tss'] }
      })
    )
    expect(result).toMatchObject({ changed: 1, skipped: 1 })
    expect(undo.lines.map((line) => line.id)).toEqual(['higher'])
    expect((await loads()).high).toBe(77)
  })

  it('restores the workout at which the run stopped only when asked, never an entered load', async () => {
    const { undo } = await apply()
    const lines = undo.lines.map(({ id, before }) => ({ id, before }))
    await prisma.workout.update({
      where: { id: 'higher' },
      data: { tss: 77, manuallyEditedFields: ['tss'] }
    })
    const held = await restoreLoads(db, userId, lines, { apply: true })
    expect(held).toMatchObject({ restored: 0, unfinished: 1, changedSince: 1 })

    await restoreLoads(db, userId, lines, { apply: true, includeUnfinished: true })
    expect(await loads()).toMatchObject({ high: 2000, higher: 77 })
  })
})
