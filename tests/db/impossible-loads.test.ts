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

  const apply = async (minLoad = 500) => {
    const undoPath = join(folder, `${++run}.jsonl`)
    const result = await recalculateImpossibleLoads(db, userId, minLoad, {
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
    expect(result).toEqual({ found: 2, changed: 2, stillImpossible: 0, failed: 0 })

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

    expect((await restoreLoads(db, userId, undo.lines, false)).restored).toBe(2)
    expect((await loads()).high).not.toBe(2000)

    const restored = await restoreLoads(db, userId, undo.lines, true)
    expect(restored).toEqual({ restored: 2, already: 0, changedSince: 0 })
    expect(await loads()).toEqual(before)
    expect(await lastFitness()).toBeGreaterThan(lowered)
    expect((await restoreLoads(db, userId, undo.lines, true)).already).toBe(2)
  })

  it('leaves a load alone that changed after the run', async () => {
    const { undo } = await apply()
    await prisma.workout.update({ where: { id: 'high' }, data: { tss: 77 } })
    const restored = await restoreLoads(db, userId, undo.lines, true)
    expect(restored).toEqual({ restored: 1, already: 0, changedSince: 1 })
    expect((await loads()).high).toBe(77)
  })
})
