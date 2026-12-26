import chalk from 'chalk'
import type { PrismaClient } from '@prisma/client'
import { normalizeTSS } from '../../server/utils/normalize-tss'
import { isImplausibleLoad } from '../../server/utils/power-metrics'
import { hasEditedTss } from '../../server/utils/workout-edits'
import { withoutConsoleLog } from './hidden-duplicates'
import { hasOldFitness, recalculateFitness, restoreFitness, type FitnessStep } from './fitness'
import {
  describeError,
  readRepairUndoFile,
  UndoWriteError,
  type RepairUndoFile
} from './repair-undo'

/** What a repair can write to a workout. */
const LOAD_SELECT = {
  tss: true,
  tssEstimate: true,
  hrLoad: true,
  trainingLoad: true,
  trimp: true
} as const
const LOAD_FIELDS = Object.keys(LOAD_SELECT) as (keyof typeof LOAD_SELECT)[]
/** Also what tells whether a load may change. */
export const EDIT_SELECT = {
  ...LOAD_SELECT,
  source: true,
  isDuplicate: true,
  manuallyEditedFields: true
} as const
type Loads = Record<keyof typeof LOAD_SELECT, number | null>
/** `after` is missing if the run was stopped before it could save that. */
export type LoadStep = { userId: string; id: string; before: Loads; after?: Loads }
/** The loads one by one, then the fitness of their account, which an interrupted run doesn't have. */
export type LoadRepairStep = LoadStep | FitnessStep
type FoundWorkout = Loads & {
  id: string
  durationSec: number
  isDuplicate: boolean
  /** Loads that are possible, but known to be wrong. They are removed first. */
  refused?: ('tss' | 'trimp')[]
}

const pickLoads = (row: Loads) =>
  Object.fromEntries(LOAD_FIELDS.map((field) => [field, row[field]])) as Loads
/** `saved` can come from an older undo file, which has fewer fields. */
const isSameLoads = (row: Loads, saved: Partial<Loads>) =>
  LOAD_FIELDS.every((field) => saved[field] === undefined || row[field] === saved[field])

/** The loads that nobody can reach in that time, or that are negative. */
export function impossibleLoadFields(row: Loads, durationSec: number) {
  return (['tss', 'trainingLoad', 'hrLoad', 'trimp'] as const).filter((field) => {
    const load = row[field]
    return load !== null && (load < 0 || isImplausibleLoad(load, durationSec))
  })
}

export const readLoadRepair = (path: string, command: string, isProd: boolean) =>
  readRepairUndoFile<LoadRepairStep>(path, command, isProd, (step) =>
    'rows' in step ? `fitness ${step.userId}` : step.id
  )

/**
 * Fitness of the whole account. A shorter range would build on values that an interrupted run left
 * out of date.
 */
async function updateFitness(
  userId: string,
  undo: Pick<RepairUndoFile<FitnessStep>, 'save'>,
  allowImplausible: boolean
): Promise<boolean> {
  try {
    const { isHeld } = await recalculateFitness(userId, undo, { allowImplausible })
    if (isHeld) console.log(chalk.yellow(`  fitness left as it is, implausible: ${userId}`))
    return !isHeld
  } catch (error) {
    if (error instanceof UndoWriteError) throw error
    console.error(chalk.red(`  fitness and fatigue not recalculated (${describeError(error)})`))
    return false
  }
}

/** Works out the loads of the given workouts of one account again, then its fitness. */
export async function recalculateLoads(
  prisma: PrismaClient,
  userId: string,
  workouts: FoundWorkout[],
  {
    undo,
    force,
    clearFirst = false,
    allowImplausible = false,
    verbose = false
  }: {
    undo: Pick<RepairUndoFile<LoadRepairStep>, 'save'>
    /** Replaces a load that is there. */
    force: boolean
    /** Removes impossible loads first, which the normal calculation would take over. */
    clearFirst?: boolean
    /** Updates fitness also if nobody can reach the result. */
    allowImplausible?: boolean
    verbose?: boolean
  }
) {
  const result = { changed: 0, stillImpossible: 0, skipped: 0, failed: 0, fitnessFailed: false }
  for (const workout of workouts) {
    const { id, durationSec, isDuplicate, tss, refused = [] } = workout
    const before = pickLoads(workout)
    try {
      // A sync or the athlete may have changed it since the list was read
      const current = await prisma.workout.findFirst({ where: { id, userId }, select: EDIT_SELECT })
      if (
        !current ||
        !isSameLoads(current, before) ||
        current.isDuplicate !== isDuplicate ||
        hasEditedTss(current)
      ) {
        result.skipped++
        console.log(chalk.yellow(`  skipped, changed meanwhile: ${id}`))
        continue
      }
      undo.save({ userId, id, before })
      try {
        const toClear = [
          ...new Set([...(clearFirst ? impossibleLoadFields(before, durationSec) : []), ...refused])
        ]
        if (toClear.length > 0) {
          await prisma.workout.update({
            where: { id },
            data: Object.fromEntries(toClear.map((field) => [field, null])),
            select: { id: true }
          })
        }
        try {
          await withoutConsoleLog(() => normalizeTSS(id, userId, force))
        } catch (error) {
          // Without its old load the next run would not find it
          if (toClear.length > 0) {
            await prisma.workout.update({ where: { id }, data: before, select: { id: true } })
          }
          throw error
        }
      } finally {
        const after = await prisma.workout.findUnique({ where: { id }, select: LOAD_SELECT })
        if (after) {
          undo.save({ userId, id, before, after })
          const isSame = tss !== null && after.tss === tss && refused.includes('tss')
          if (isSame || impossibleLoadFields(after, durationSec).includes('tss')) {
            result.stillImpossible++
          }
          if (after.tss !== tss || after.trainingLoad !== before.trainingLoad) result.changed++
          if (verbose) console.log(`  ${id}: ${tss} -> ${after.tss}`)
        }
      }
    } catch (error) {
      if (error instanceof UndoWriteError) throw error
      result.failed++
      console.error(chalk.red(`  failed (${describeError(error)}): ${id}`))
    }
  }
  result.fitnessFailed = !(await updateFitness(userId, undo, allowImplausible))
  return result
}

type RestoreOptions = { apply: boolean; includeUnfinished?: boolean }

/** Puts the old loads of one account back, and its old fitness if that still fits them. */
async function restoreAccount(
  prisma: PrismaClient,
  userId: string,
  steps: LoadRepairStep[],
  { apply, includeUnfinished = false }: RestoreOptions
) {
  const result = { restored: 0, already: 0, unfinished: 0, changedSince: 0 }
  for (const step of steps) {
    if ('rows' in step) continue
    const { id, before, after } = step
    const current = await prisma.workout.findFirst({ where: { id, userId }, select: EDIT_SELECT })
    if (current && isSameLoads(current, before)) {
      result.already++
      continue
    }
    if (current && !after && !includeUnfinished && !hasEditedTss(current)) {
      result.unfinished++
      console.log(
        chalk.yellow(
          `  the run stopped at this one: ${id}, ${before.tss} before, now ${current.tss}`
        )
      )
      continue
    }
    if (!current || hasEditedTss(current) || (after && !isSameLoads(current, after))) {
      result.changedSince++
      console.log(chalk.yellow(`  left alone, changed since: ${id}`))
      continue
    }
    if (apply) {
      const { count } = await prisma.workout.updateMany({
        where: { id, userId, ...pickLoads(current) },
        data: before
      })
      if (count === 0) {
        result.changedSince++
        continue
      }
    }
    result.restored++
  }
  if (!apply) return result

  const fitness = steps.find((step) => 'rows' in step)
  if (!fitness) {
    // The run didn't get to it, so the old values are still there
    if (result.restored > 0) {
      console.log(
        chalk.yellow(`  the run didn't change fitness, check with "backfill fitness": ${userId}`)
      )
    }
    return result
  }
  await restoreFitness(prisma, fitness, true)
  const isComplete = result.unfinished === 0 && result.changedSince === 0
  if (!isComplete || !(await hasOldFitness(prisma, fitness))) {
    // Something changed since the run: work it out from the loads as they are
    await recalculateFitness(userId, { save: () => {} }, { allowImplausible: true })
  }
  return result
}

/**
 * Puts the old loads back, except where something else changed them since. Whether that is so can't
 * be told for a workout without `after`, so it needs `includeUnfinished`. It can be repeated.
 */
export async function restoreLoads(
  prisma: PrismaClient,
  steps: LoadRepairStep[],
  options: RestoreOptions
) {
  const totals = { restored: 0, already: 0, unfinished: 0, changedSince: 0, failed: 0 }
  for (const userId of new Set(steps.map((step) => step.userId))) {
    try {
      const own = steps.filter((step) => step.userId === userId)
      const result = await restoreAccount(prisma, userId, own, options)
      for (const key of Object.keys(result) as (keyof typeof result)[]) totals[key] += result[key]
    } catch (error) {
      totals.failed++
      console.error(chalk.red(`Account ${userId} failed (${describeError(error)})`))
    }
  }
  return totals
}

export function reportRestore(
  apply: boolean,
  result: Awaited<ReturnType<typeof restoreLoads>>
): void {
  console.log(
    `${apply ? 'Restored' : 'To restore'}: ${result.restored}, already as before: ${result.already}, left alone: ${result.changedSince}, unfinished (--include-unfinished): ${result.unfinished}, failed accounts: ${result.failed}`
  )
  if (result.failed > 0) process.exitCode = 1
}
