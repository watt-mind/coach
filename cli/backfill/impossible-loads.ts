import { Command } from 'commander'
import chalk from 'chalk'
import type { PrismaClient } from '@prisma/client'
import { isImplausiblePowerTSS } from '../../server/utils/power-metrics'
import { hasEditedTss } from '../../server/utils/workout-edits'
import {
  EDIT_SELECT,
  readLoadRepair,
  recalculateLoads,
  reportRestore,
  restoreLoads,
  type LoadRepairStep
} from './load-repair'
import { addRepairOptions, RepairUndoFile, runRepair } from './repair-undo'

/** Visible workouts whose stored load nobody can reach in that time, without hand-entered ones. */
export async function findImpossibleLoads(prisma: PrismaClient, userId: string, minLoad: number) {
  const workouts = await prisma.workout.findMany({
    where: {
      userId,
      isDuplicate: false,
      // normalizeTSS keeps the load of Intervals.icu
      source: { not: 'intervals' },
      durationSec: { gt: 0 },
      tss: { gte: minLoad }
    },
    select: { id: true, type: true, durationSec: true, ...EDIT_SELECT },
    orderBy: { date: 'asc' }
  })
  return workouts.filter((w) => isImplausiblePowerTSS(w.tss!, w.durationSec) && !hasEditedTss(w))
}

const impossibleLoadsCommand = new Command('impossible-loads')

addRepairOptions(impossibleLoadsCommand)
  .description('Recalculate stored training loads of one account that nobody can reach')
  .requiredOption('--user <email_or_id>', 'The account')
  .option('--min-load <number>', 'Only workouts with at least this load', '100')
  .option('--expect <number>', 'With --apply: how many workouts the dry run listed')
  .addHelpText(
    'after',
    `
Such loads come from a threshold power that is far too low. The new load uses the threshold power
of the workout's day, and heart rate where power still gives an impossible one. Use the code of the
running release, or a sync can calculate the old values again.

Loads from Intervals.icu and those entered by the athlete never change. Fitness and fatigue are
recalculated for the whole account. --apply needs --expect and stops if the number of workouts is
another one. It saves the old values to a file in backups/, or to --undo-file.

If a run is interrupted, fitness and fatigue are out of date. Run it again with the number that a
new dry run shows, also if that is 0: this recalculates them. Each run has its own undo file; to
undo several, restore the last one first. An interrupted restore can be repeated.
`
  )
  .action(async (options) => {
    const minLoad = Number(options.minLoad)
    if (!(minLoad > 0)) {
      console.error(chalk.red('--min-load must be a number above 0.'))
      process.exit(1)
    }
    if (options.apply && !options.restore && options.expect === undefined) {
      console.error(chalk.red('--apply needs --expect with the number from the dry run.'))
      process.exit(1)
    }
    await runRepair(options, async (prisma, isProd, apply) => {
      const user = await prisma.user.findFirst({
        where: { OR: [{ id: options.user }, { email: options.user }] },
        select: { id: true, ftp: true }
      })
      if (!user) throw new Error('Account not found.')

      if (options.restore) {
        const steps = readLoadRepair(options.restore, 'impossible-loads', isProd)
        const own = steps.filter((step) => step.userId === user.id)
        if (steps.length > own.length) throw new Error('That run was on another account.')
        const includeUnfinished = Boolean(options.includeUnfinished)
        reportRestore(apply, await restoreLoads(prisma, own, { apply, includeUnfinished }))
        return
      }

      const workouts = await findImpossibleLoads(prisma, user.id, minLoad)
      console.log(`Account ${user.id}, threshold power in the profile: ${user.ftp ?? 'none'}`)
      if (!apply) {
        for (const w of workouts) {
          console.log(`  ${w.id}: ${w.source} ${w.type}, ${w.durationSec} s, load ${w.tss}`)
        }
        console.log(chalk.green(`Workouts to recalculate: ${workouts.length}`))
        return
      }
      if (String(workouts.length) !== options.expect.trim()) {
        throw new Error(
          `Found ${workouts.length} workouts, not ${options.expect}. Nothing changed.`
        )
      }
      const undo = new RepairUndoFile<LoadRepairStep>('impossible-loads', isProd, options.undoFile)
      console.log(`Undo file, keep it: ${undo.path}`)
      const result = await recalculateLoads(prisma, user.id, workouts, {
        undo,
        force: true,
        // The rest of the account can still be wrong, but this only brings it closer
        allowImplausible: true,
        verbose: true
      })
      console.log(
        chalk.green(
          `Done. Changed: ${result.changed} of ${workouts.length}, skipped: ${result.skipped}, still impossible: ${result.stillImpossible}, failed: ${result.failed}`
        )
      )
      if (result.failed || result.stillImpossible || result.skipped || result.fitnessFailed) {
        process.exitCode = 1
      }
    })
  })

export default impossibleLoadsCommand
