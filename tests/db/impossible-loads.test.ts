import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { recalculateFitness, restoreFitness } from '../../cli/backfill/fitness'
import type { FitnessStep } from '../../cli/backfill/fitness'
import { findImpossibleLoads } from '../../cli/backfill/impossible-loads'
import {
  readLoadRepair,
  recalculateLoads,
  restoreLoads,
  type LoadRepairStep,
  type LoadStep
} from '../../cli/backfill/load-repair'
import { findMissingLoads } from '../../cli/backfill/missing-loads'
import { readRepairUndoFile, RepairUndoFile, UndoWriteError } from '../../cli/backfill/repair-undo'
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
const splitSteps = (steps: LoadRepairStep[]) => ({
  steps,
  lines: steps.filter((step): step is LoadStep => 'id' in step)
})
const noUndo = { save: () => {} }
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
    await recalculateFitness(userId, noUndo, { allowImplausible: true })
    // Out of date before the repair, and not its business
    await prisma.workout.update({ where: { id: 'long' }, data: { ctl: 5, atl: 6 } })
  })

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: userId } })
    rmSync(folder, { recursive: true })
  })

  const apply = async (minLoad = 500, meanwhile?: () => Promise<unknown>) => {
    const found = await findImpossibleLoads(db, userId, minLoad)
    await meanwhile?.()
    return recalculate(found, true, true)
  }
  const recalculate = async (
    found: Awaited<ReturnType<typeof findImpossibleLoads>>,
    force: boolean,
    allowImplausible = false,
    clearFirst = false
  ) => {
    const undo = new RepairUndoFile<LoadRepairStep>('loads', false, join(folder, `${++run}.jsonl`))
    const result = await recalculateLoads(db, userId, found, {
      undo,
      force,
      allowImplausible,
      clearFirst
    })
    return {
      result,
      undo: splitSteps(readLoadRepair(undo.path, 'loads', false))
    }
  }

  it('finds only visible loads that nobody can reach, without entered or provider ones', async () => {
    const ids = async (minLoad: number) =>
      (await findImpossibleLoads(db, userId, minLoad)).map((w) => w.id)
    expect(await ids(500)).toEqual(['high', 'higher'])
    expect(await ids(2500)).toEqual(['higher'])
  })

  it('finds negative loads, whatever the minimum, and replaces them', async () => {
    await addRun('negative', 8, -40)
    const found = await findImpossibleLoads(db, userId, 2500)
    expect(found.map((w) => w.id)).toEqual(['higher', 'negative'])
    await recalculate(found, true, true)
    expect((await loads()).negative).toBeGreaterThan(0)
  })

  it('replaces effort scores of Strava that are too high for a load (CW-1408)', async () => {
    const score = (id: string, day: number, tss: number, trimp = tss) =>
      addRun(id, day, tss, { source: 'strava', trimp, rawJson: { suffer_score: trimp } })
    await score('score', 8, 200)
    await score('fine', 9, 140)
    await score('own', 10, 200, 90)
    const found = await findImpossibleLoads(db, userId, 100)
    expect(found.map((w) => w.id)).toEqual(['high', 'higher', 'score'])
    const { result } = await recalculate(found, true, true)
    expect(result).toMatchObject({ changed: 3, stillImpossible: 0 })
    expect((await loads()).score).toBeLessThan(100)
  })

  it('finds such scores in other places too, and calculates very long days (CW-1408)', async () => {
    const strava = (trimp: number) => ({
      source: 'strava',
      trimp,
      averageHr: 155,
      rawJson: { suffer_score: trimp }
    })
    await addRun('long-day', 8, 1400, { ...strava(1400), durationSec: 8.5 * 3600 })
    await addRun('only-score', 9, 0, { ...strava(200), tss: null })
    await addRun('merged', 10, 200, { trimp: 200 })
    await addRun('copy', 10, 200, { ...strava(200), isDuplicate: true, duplicateOf: 'merged' })
    await addRun('own', 11, 80, { trimp: 200 })
    // Merged on: the one that took the score over is hidden too
    await addRun('last', 12, 180, { trimp: 180 })
    await addRun('between', 12, 180, { trimp: 180, isDuplicate: true, duplicateOf: 'last' })
    await addRun('first', 12, 180, { ...strava(180), isDuplicate: true, duplicateOf: 'between' })
    // The same number, but possible in that time
    await addRun('longer', 13, 190, { trimp: 190, durationSec: 3 * 3600 })
    await addRun('short', 13, 190, { ...strava(190), isDuplicate: true, duplicateOf: 'longer' })
    const before = await loads()
    const found = await findImpossibleLoads(db, userId, 100)
    const ids = ['high', 'higher', 'long-day', 'only-score', 'merged', 'last']
    expect(found.map((w) => w.id)).toEqual(ids)

    const { result, undo } = await recalculate(found, true, true)
    expect(result).toMatchObject({ changed: 6, stillImpossible: 0 })
    const after = await loads()
    expect(after['long-day']).toBeGreaterThan(400)
    expect(after['long-day']).toBeLessThan(700)
    for (const id of ['only-score', 'merged', 'last']) {
      expect(after[id]).toBeGreaterThan(0)
      expect(after[id]).toBeLessThan(100)
    }
    expect(await findImpossibleLoads(db, userId, 100)).toEqual([])
    await restoreLoads(db, undo.steps, { apply: true })
    expect(await loads()).toEqual(before)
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

  it('removes those of Intervals.icu, also negative ones, and can put them back', async () => {
    const intervals = { source: 'intervals', averageHr: null }
    await prisma.workout.update({ where: { id: 'provider' }, data: { trainingLoad: 2000 } })
    await addRun('negative', 8, 50, { ...intervals, trainingLoad: -2147483648 })
    // The moving time misses most of it, and the import takes its load
    await addRun('gym', 9, 120, { ...intervals, durationSec: 60, elapsedTimeSec: 5400 })
    await recalculateFitness(userId, noUndo, { allowImplausible: true })
    const all = () =>
      prisma.workout.findMany({
        where: { userId },
        select: { id: true, tss: true, tssEstimate: true, trainingLoad: true, ctl: true },
        orderBy: { id: 'asc' }
      })
    const before = await all()

    const found = await findImpossibleLoads(db, userId, 100, true)
    expect(found.map((w) => w.id)).toEqual(['provider', 'negative'])
    const { result, undo } = await recalculate(found, false, true, true)
    expect(result).toMatchObject({ stillImpossible: 0, skipped: 0, failed: 0 })
    const after = new Map((await all()).map((w) => [w.id, w]))
    expect(after.get('provider')).toMatchObject({ trainingLoad: null })
    expect(after.get('provider')!.tss).toBeLessThan(100)
    expect(after.get('negative')).toMatchObject({ trainingLoad: null, tss: 50 })
    expect(await findImpossibleLoads(db, userId, 100, true)).toEqual([])

    await restoreLoads(db, undo.steps, { apply: true })
    expect(await all()).toEqual(before)
  })

  it('keeps the old load of Intervals.icu when the new one cannot be worked out', async () => {
    await prisma.workout.update({ where: { id: 'provider' }, data: { trainingLoad: 2000 } })
    const found = await findImpossibleLoads(db, userId, 100, true)
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    const update = prisma.workout.update.bind(prisma.workout)
    const spy = vi.spyOn(prisma.workout, 'update')
    spy.mockImplementationOnce(update).mockImplementationOnce((() => {
      throw new Error('connection lost')
    }) as any)
    const { result } = await recalculate(found, false, true, true)
    spy.mockRestore()
    expect(result.failed).toBe(1)
    expect(await findImpossibleLoads(db, userId, 100, true)).toEqual(found)
  })

  it('restores from an undo file with fewer loads', async () => {
    const { undo } = await apply()
    const old = undo.lines.map(({ before, after, ...step }) => {
      const keep = ({ tss, tssEstimate, hrLoad }: any) => ({ tss, tssEstimate, hrLoad })
      return { ...step, before: keep(before), after: keep(after) }
    })
    expect(await restoreLoads(db, old as any, { apply: true })).toMatchObject({
      restored: 2,
      changedSince: 0
    })
  })

  it('puts the old loads and fitness back', async () => {
    const before = await loads()
    const fitnessBefore = await fitness()
    const { undo } = await apply()
    const lowered = await lastFitness()

    expect((await restoreLoads(db, undo.steps, { apply: false })).restored).toBe(2)
    expect((await loads()).high).not.toBe(2000)

    const restored = await restoreLoads(db, undo.steps, { apply: true })
    expect(restored).toMatchObject({ restored: 2, already: 0, changedSince: 0 })
    expect(await loads()).toEqual(before)
    expect(await fitness()).toEqual(fitnessBefore)
    expect(fitnessBefore.at(-1)!.ctl).toBeGreaterThan(lowered)
    expect((await restoreLoads(db, undo.steps, { apply: true })).already).toBe(2)
  })

  it('leaves a load alone that changed after the run', async () => {
    const { undo } = await apply()
    await prisma.workout.update({ where: { id: 'high' }, data: { tss: 77 } })
    const restored = await restoreLoads(db, undo.steps, { apply: true })
    expect(restored).toMatchObject({ restored: 1, already: 0, changedSince: 1 })
    expect((await loads()).high).toBe(77)
  })

  it('corrects fitness that an interrupted run or restore left out of date', async () => {
    const { undo } = await apply()
    const low = await fitness()
    await restoreLoads(db, undo.steps, { apply: true })
    const high = await fitness()

    // The run stopped after the first workout, or after the last one
    for (const done of [undo.lines.slice(0, 1), undo.lines]) {
      await restoreLoads(db, undo.steps, { apply: true })
      for (const { id, after } of done) {
        await prisma.workout.update({ where: { id }, data: after! })
      }
      await apply()
      expect(await fitness()).toEqual(low)
    }

    // The restore stopped after the first workout
    await apply()
    const [first] = undo.lines
    await prisma.workout.update({ where: { id: first!.id }, data: first!.before })
    await restoreLoads(db, undo.steps, { apply: true })
    expect(await fitness()).toEqual(high)
  })

  it('works fitness out again when a workout arrived between the run and its restore', async () => {
    const { undo } = await apply()
    // As stored by a computer whose clock is behind
    await addRun('new', 9, 50, { createdAt: new Date(Date.now() - 60_000) })
    await recalculateFitness(userId, noUndo, { allowImplausible: true })
    await restoreLoads(db, undo.steps, { apply: true })
    const restored = await fitness()
    await recalculateFitness(userId, noUndo, { allowImplausible: true })
    expect(await fitness()).toEqual(restored)
    expect(restored.at(-1)!.ctl).toBeGreaterThan(150)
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
    const lines = undo.lines.map(({ id, before }) => ({ userId, id, before }))
    await prisma.workout.update({
      where: { id: 'higher' },
      data: { tss: 77, manuallyEditedFields: ['tss'] }
    })
    const held = await restoreLoads(db, lines, { apply: true })
    expect(held).toMatchObject({ restored: 0, unfinished: 1, changedSince: 1 })

    await restoreLoads(db, lines, { apply: true, includeUnfinished: true })
    expect(await loads()).toMatchObject({ high: 2000, higher: 77 })
  })
  it('fills missing loads, not of endless recordings, and empties them again', async () => {
    const none = { tss: null }
    await addRun('missing', 8, 0, none)
    await addRun('part-hidden', 9, 0, { ...none, isDuplicate: true })
    await addRun('endless', 10, 0, { ...none, durationSec: 13 * 3600 })
    await addRun('old-clock', 11, 0, { ...none, date: new Date('1989-12-31T00:00:00Z') })
    const before = await loads()
    const found = await findMissingLoads(db, userId)
    expect(found.map((w) => w.id)).toEqual(['missing'])

    const { result, undo } = await recalculate(found as any, false)
    expect(result).toMatchObject({ changed: 1, skipped: 0, failed: 0 })
    const after = await loads()
    expect(after.missing).toBeGreaterThan(0)
    expect(after).toEqual({ ...before, missing: after.missing })

    await restoreLoads(db, undo.lines, { apply: true })
    expect(await loads()).toEqual(before)
  })

  it('fills loads but keeps fitness when nobody can reach it', async () => {
    await addRun('missing', 8, 0, { tss: null })
    const before = await fitness()
    const { result, undo } = await recalculate((await findMissingLoads(db, userId)) as any, false)
    expect(result).toMatchObject({ changed: 1, fitnessFailed: true })
    expect(await fitness()).toEqual(before)

    await restoreLoads(db, undo.steps, { apply: true })
    expect((await loads()).missing).toBeNull()
    expect(await fitness()).toEqual(before)
  })

  it('stops at once when the undo file cannot be written', async () => {
    const save = vi.fn(() => {
      throw new UndoWriteError('full')
    })
    const before = await loads()
    const found = await findImpossibleLoads(db, userId, 500)
    await expect(
      recalculateLoads(db, userId, found, { undo: { save }, force: true })
    ).rejects.toThrow('full')
    expect(save).toHaveBeenCalledTimes(1)
    expect(await loads()).toEqual(before)

    const undo = new RepairUndoFile<object>('loads', false, join(folder, `${++run}.jsonl`))
    const circular: any = {}
    circular.self = circular
    expect(() => undo.save(circular)).toThrow(UndoWriteError)
    expect(() => undo.save({})).toThrow(UndoWriteError)
  })

  describe('fitness of all workouts', () => {
    const undoFile = () =>
      new RepairUndoFile<FitnessStep>('fitness', false, join(folder, `${++run}.jsonl`))

    beforeEach(async () => {
      await prisma.workout.deleteMany({ where: { userId, tss: { gte: 1000 } } })
    })

    it('recalculates it and puts the old values back', async () => {
      const before = await fitness()
      expect(await recalculateFitness(userId)).toMatchObject({ changed: 2, isHeld: false })
      expect(await fitness()).toEqual(before)

      const undo = undoFile()
      await recalculateFitness(userId, undo)
      const after = await fitness()
      expect(after).not.toEqual(before)
      expect(await recalculateFitness(userId)).toMatchObject({ changed: 0 })

      // One of them changed since
      await prisma.workout.update({ where: { id: 'normal' }, data: { ctl: 42 } })
      const [step] = readRepairUndoFile<FitnessStep>(undo.path, 'fitness', false, (s) => s.userId)
      expect(await restoreFitness(db, step!, false)).toBe(1)
      expect(await restoreFitness(db, step!, true)).toBe(1)
      expect(await fitness()).toEqual([before[0], { ...after[1], ctl: 42 }])
    })

    it('leaves an account alone whose result nobody can reach', async () => {
      await prisma.workout.update({ where: { id: 'long' }, data: { tss: 362_000 } })
      const before = await fitness()
      expect((await recalculateFitness(userId, undoFile())).isHeld).toBe(true)
      expect(await fitness()).toEqual(before)
    })
  })
})
