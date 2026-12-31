import { Command, Option } from 'commander'
import chalk from 'chalk'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  EDIT_SELECT,
  readLoadRepair,
  recalculateLoads,
  reportRestore,
  restoreLoads,
  type LoadRepairStep
} from './load-repair'
import {
  addRepairOptions,
  describeError,
  RepairUndoFile,
  runRepair,
  UndoWriteError
} from './repair-undo'

/** Providers whose imports didn't calculate a training load before CW-1212. */
const DEFAULT_SOURCES = ['garmin', 'polar']
const SOURCES = [...DEFAULT_SOURCES, 'whoop']

/** A longer recording is more likely a watch that was left on, and an older one has a wrong clock. */
const MAX_DURATION_SEC = 12 * 60 * 60
const EARLIEST = new Date('2000-01-01T00:00:00Z')

export async function findMissingLoads(
  prisma: PrismaClient,
  userId: string,
  sources: string[] = DEFAULT_SOURCES
) {
  // Deduplication hides the whole of a triathlon at the next sync. Its parts have the load.
  const parts = await prisma.workout.findMany({
    where: {
      userId,
      source: 'garmin',
      rawJson: { path: ['parentSummaryId'], not: Prisma.AnyNull }
    },
    select: { rawJson: true }
  })
  const partCounts = new Map<string, number>()
  for (const { rawJson } of parts) {
    const parentId = String((rawJson as Record<string, any>).parentSummaryId)
    partCounts.set(parentId, (partCounts.get(parentId) ?? 0) + 1)
  }
  const splitWholes = [...partCounts].filter(([, count]) => count > 1).map(([id]) => id)

  return prisma.workout.findMany({
    where: {
      userId,
      source: { in: sources },
      durationSec: { gt: 0, lte: MAX_DURATION_SEC },
      date: { gte: EARLIEST },
      NOT: { source: 'garmin', externalId: { in: splitWholes } },
      AND: [
        { OR: [{ tss: null }, { tss: 0 }] },
        { OR: [{ trimp: null }, { trimp: 0 }] },
        // Deduplication shows hidden parts of a triathlon again, and then their load counts.
        {
          OR: [
            { isDuplicate: false },
            { rawJson: { path: ['parentSummaryId'], not: Prisma.AnyNull } }
          ]
        }
      ]
    },
    select: { id: true, durationSec: true, ...EDIT_SELECT },
    orderBy: { date: 'asc' }
  })
}

const missingLoadsCommand = new Command('missing-loads')

addRepairOptions(missingLoadsCommand)
  .description('Calculate the training load of Garmin, Polar or WHOOP workouts that have none')
  .option('--user <email_or_id>', 'Only this account')
  .addOption(new Option('--source <name>', 'Only workouts of this provider').choices(SOURCES))
  .addHelpText(
    'after',
    `
WHOOP is only covered with --source whoop.

Left out are the whole of a triathlon from Garmin if its parts are stored, recordings over 12 hours
and those dated before 2000.

Fitness and fatigue of the affected accounts are recalculated and rise, from their first such
workout on, and form changes with them. An account keeps its fitness if nobody can reach the new
one, and is listed: correct its other loads or wellness values, then run "backfill fitness". A load that is already there never changes. The output has
ids and counts only.

If a run is interrupted, run it again, then "backfill fitness": the last account can have old
fitness values. Each run has its own undo file; to undo several, restore the last one first.
`
  )
  .action((options) =>
    runRepair(options, async (prisma, isProd, apply) => {
      const sources = options.source ? [options.source] : DEFAULT_SOURCES
      const onlyUser = options.user && { OR: [{ id: options.user }, { email: options.user }] }
      if (options.restore) {
        const steps = readLoadRepair(options.restore, 'missing-loads', isProd)
        const only =
          onlyUser &&
          (await prisma.user.findFirstOrThrow({ where: onlyUser, select: { id: true } }))
        const own = steps.filter((step) => !only || step.userId === only.id)
        const includeUnfinished = Boolean(options.includeUnfinished)
        reportRestore(apply, await restoreLoads(prisma, own, { apply, includeUnfinished }))
        return
      }

      const users = await prisma.user.findMany({
        where: {
          workouts: { some: { source: { in: sources }, isDuplicate: false } },
          ...onlyUser
        },
        select: { id: true },
        orderBy: { id: 'asc' }
      })
      const undo = apply
        ? new RepairUndoFile<LoadRepairStep>('missing-loads', isProd, options.undoFile)
        : undefined
      if (undo) console.log(`Undo file, keep it: ${undo.path}`)

      const totals = { accounts: 0, found: 0, filled: 0, skipped: 0, failed: 0 }
      const staleLoads: string[] = []
      for (const { id } of users) {
        try {
          const workouts = await findMissingLoads(prisma, id, sources)
          if (workouts.length === 0) continue
          totals.accounts++
          totals.found += workouts.length
          if (!undo) {
            console.log(`Account ${id}: ${workouts.length} without a load`)
            continue
          }
          const result = await recalculateLoads(prisma, id, workouts, { undo, force: false })
          totals.filled += result.changed
          totals.skipped += result.skipped
          totals.failed += result.failed
          if (result.fitnessFailed) staleLoads.push(id)
          console.log(`Account ${id}: ${workouts.length} without a load, ${result.changed} filled`)
        } catch (error) {
          if (error instanceof UndoWriteError) throw error
          if (undo) staleLoads.push(id)
          totals.failed++
          console.error(chalk.red(`Account ${id} failed (${describeError(error)})`))
        }
      }
      console.log(chalk.green(`\n${apply ? 'Done.' : 'Dry run complete.'}`))
      console.log(
        `Accounts: ${totals.accounts}, workouts without a load: ${totals.found}, filled: ${totals.filled}, skipped: ${totals.skipped}, failed: ${totals.failed}`
      )
      if (staleLoads.length > 0) {
        console.error(
          chalk.red(`Fitness to recalculate with "backfill fitness": ${staleLoads.join(', ')}`)
        )
      }
      if (totals.failed > 0 || staleLoads.length > 0) process.exitCode = 1
    })
  )

export default missingLoadsCommand
