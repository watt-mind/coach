import { Command } from 'commander'
import chalk from 'chalk'
import type { PrismaClient } from '@prisma/client'
import { recalculateAllStress } from '../../server/utils/calculate-workout-stress'
import { withoutConsoleLog } from './hidden-duplicates'
import {
  addRepairOptions,
  describeError,
  readRepairUndoFile,
  RepairUndoFile,
  runRepair,
  UndoWriteError
} from './repair-undo'

type Value = number | null
/** Workout, fitness and fatigue before, and after. */
type Row = [id: string, ctl: Value, atl: Value, newCtl: number, newAtl: number]
export type FitnessStep = {
  userId: string
  savedAt: string
  /** How many workouts the run saw. Older undo files don't have it. */
  workoutCount?: number
  rows: Row[]
}

/** More than the best professionals reach in the hardest weeks, so the stored loads are wrong. */
const MAX_FITNESS = 200
const MAX_FATIGUE = 300
const isPlausible = ({ ctl, atl }: { ctl: number; atl: number }) =>
  ctl >= 0 && ctl <= MAX_FITNESS && atl >= 0 && atl <= MAX_FATIGUE

/**
 * Recalculates the whole account. Without `undo` it only looks. `isHeld` means that nobody can
 * reach the result, and that nothing was written, unless `allowImplausible`.
 */
export async function recalculateFitness(
  userId: string,
  undo?: Pick<RepairUndoFile<FitnessStep>, 'save'>,
  { allowImplausible = false } = {}
) {
  let isHeld = false
  const { workoutCount, changedCount } = await withoutConsoleLog(() =>
    recalculateAllStress(userId, {
      dryRun: !undo,
      beforeWrite: (changed, unchanged) => {
        isHeld = !allowImplausible && ![...changed, ...unchanged].every(isPlausible)
        if (isHeld) return false
        if (undo && changed.length > 0) {
          const rows = changed.map(({ id, ctl, atl, old }): Row => [id, old.ctl, old.atl, ctl, atl])
          undo.save({
            userId,
            savedAt: new Date().toISOString(),
            workoutCount: changed.length + unchanged.length,
            rows
          })
        }
        return true
      }
    })
  )
  return { workoutCount, changed: changedCount, isHeld }
}

/** Puts the old values back where the run's own ones still stand. Returns how many. */
export async function restoreFitness(
  prisma: PrismaClient,
  { userId, rows }: FitnessStep,
  apply: boolean
): Promise<number> {
  const values = JSON.stringify(
    rows.map(([id, ctl, atl, newCtl, newAtl]) => ({ id, ctl, atl, newCtl, newAtl }))
  )
  if (!apply) {
    const [row] = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT count(*) FROM "Workout" AS w
      JOIN jsonb_to_recordset(${values}::jsonb)
        AS v("id" text, "newCtl" float8, "newAtl" float8) ON w."id" = v."id"
      WHERE w."userId" = ${userId} AND w."ctl" = v."newCtl" AND w."atl" = v."newAtl"`
    return Number(row!.count)
  }
  return prisma.$executeRaw`
    UPDATE "Workout" AS w
    SET "ctl" = v."ctl", "atl" = v."atl", "updatedAt" = NOW()
    FROM jsonb_to_recordset(${values}::jsonb)
      AS v("id" text, "ctl" float8, "atl" float8, "newCtl" float8, "newAtl" float8)
    WHERE w."id" = v."id" AND w."userId" = ${userId}
      AND w."ctl" = v."newCtl" AND w."atl" = v."newAtl"`
}

/**
 * Whether every workout that is still there has its old values, and none came since the run, which
 * would build on the new ones.
 */
export async function hasOldFitness(
  prisma: PrismaClient,
  { userId, savedAt, workoutCount, rows }: FitnessStep
): Promise<boolean> {
  const added = await prisma.workout.count({
    where: { userId, isDuplicate: false, createdAt: { gt: new Date(savedAt) } }
  })
  if (added > 0) return false
  // The clocks of this computer and of the one that stored the workout can differ
  if (workoutCount !== undefined) {
    const count = await prisma.workout.count({ where: { userId, isDuplicate: false } })
    if (count > workoutCount) return false
  }

  const values = JSON.stringify(rows.map(([id, ctl, atl]) => ({ id, ctl, atl })))
  const other = await prisma.$queryRaw<unknown[]>`
    SELECT 1 FROM "Workout" AS w
    JOIN jsonb_to_recordset(${values}::jsonb)
      AS v("id" text, "ctl" float8, "atl" float8) ON w."id" = v."id"
    WHERE w."userId" = ${userId}
      AND (w."ctl" IS DISTINCT FROM v."ctl" OR w."atl" IS DISTINCT FROM v."atl") LIMIT 1`
  return other.length === 0
}

const fitnessCommand = new Command('fitness')

addRepairOptions(fitnessCommand)
  .description('Recalculate the fitness and fatigue of all workouts')
  .option('--user <email_or_id>', 'Only this account')
  .addHelpText(
    'after',
    `
Run it after the other repairs of loads, so that the numbers of athletes change only once. It uses
the calculation of the app and changes no training load. The output has ids and counts only.

Accounts whose result nobody can reach (fitness over ${MAX_FITNESS}, fatigue over ${MAX_FATIGUE}, or below 0) are listed
and left as they are: correct their stored loads or wellness values first.

An interrupted run can be repeated. Each run has its own undo file; to undo several, restore the
last one first. Restoring leaves alone what changed since, and lists accounts where a workout
arrived or changed meanwhile: these need "backfill fitness" for a consistent chart.
`
  )
  .action((options) =>
    runRepair(options, async (prisma, isProd, apply) => {
      const users = await prisma.user.findMany({
        where: {
          workouts: { some: { isDuplicate: false } },
          ...(options.user && { OR: [{ id: options.user }, { email: options.user }] })
        },
        select: { id: true },
        orderBy: { id: 'asc' }
      })

      if (options.restore) {
        const ids = new Set(users.map(({ id }) => id))
        const steps = readRepairUndoFile<FitnessStep>(
          options.restore,
          'fitness',
          isProd,
          (step) => step.userId
        ).filter((step) => ids.has(step.userId))
        let restored = 0
        for (const step of steps) {
          try {
            restored += await restoreFitness(prisma, step, apply)
            if (apply && !(await hasOldFitness(prisma, step))) {
              console.log(chalk.yellow(`Account ${step.userId}: changed since the run`))
            }
          } catch (error) {
            console.error(chalk.red(`Account ${step.userId} failed (${describeError(error)})`))
            process.exitCode = 1
          }
        }
        const total = steps.reduce((sum, { rows }) => sum + rows.length, 0)
        console.log(`Workouts ${apply ? 'restored' : 'to restore'}: ${restored} of ${total}`)
        return
      }

      const undo = apply
        ? new RepairUndoFile<FitnessStep>('fitness', isProd, options.undoFile)
        : undefined
      if (undo) console.log(`Undo file, keep it: ${undo.path}`)

      const totals = { accounts: 0, workouts: 0, changed: 0, failed: 0 }
      const held: string[] = []
      for (const { id } of users) {
        try {
          const { workoutCount, changed, isHeld } = await recalculateFitness(id, undo)
          totals.workouts += workoutCount
          if (isHeld) {
            held.push(id)
            continue
          }
          if (changed === 0) continue
          totals.accounts++
          totals.changed += changed
          console.log(`Account ${id}: ${changed} of ${workoutCount}`)
        } catch (error) {
          if (error instanceof UndoWriteError) throw error
          totals.failed++
          console.error(chalk.red(`Account ${id} failed (${describeError(error)})`))
        }
      }
      console.log(chalk.green(`\n${apply ? 'Done.' : 'Dry run complete.'}`))
      console.log(
        `Accounts ${apply ? 'changed' : 'to change'}: ${totals.accounts} of ${users.length}, workouts: ${totals.changed} of ${totals.workouts}, failed: ${totals.failed}`
      )
      if (held.length > 0) {
        console.log(
          chalk.yellow(`Left as they are, implausible (${held.length}): ${held.join(', ')}`)
        )
      }
      if (totals.failed > 0) process.exitCode = 1
    })
  )

export default fitnessCommand
