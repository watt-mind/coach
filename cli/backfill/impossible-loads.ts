import { Command } from 'commander'
import chalk from 'chalk'
import type { PrismaClient } from '@prisma/client'
import { isImplausibleEffortScore, refusedEffortFields } from '../../server/utils/power-metrics'
import { hasEditedTss } from '../../server/utils/workout-edits'
import {
  EDIT_SELECT,
  impossibleLoadFields,
  readLoadRepair,
  recalculateLoads,
  reportRestore,
  restoreLoads,
  type LoadRepairStep
} from './load-repair'
import { addRepairOptions, RepairUndoFile, runRepair } from './repair-undo'

/**
 * Effort scores of hidden workouts of Strava, by the visible workout that could have taken them
 * over, also through a workout that was visible in between.
 */
async function findMergedScores(prisma: PrismaClient, userId: string, minLoad: number) {
  const hidden = await prisma.workout.findMany({
    where: { userId, isDuplicate: true, duplicateOf: { not: null } },
    select: {
      id: true,
      duplicateOf: true,
      source: true,
      durationSec: true,
      tss: true,
      trimp: true
    }
  })
  const primaryIds = new Map(hidden.map((w) => [w.id, w.duplicateOf!]))
  const scores = new Map<string, number[]>()
  for (const copy of hidden) {
    if (copy.trimp === null || copy.trimp < minLoad) continue
    if (refusedEffortFields(copy).length === 0) continue
    const passed = new Set<string>()
    let id = copy.id
    while (primaryIds.has(id) && !passed.has(id)) {
      passed.add(id)
      id = primaryIds.get(id)!
    }
    scores.set(id, [...(scores.get(id) ?? []), copy.trimp])
  }
  return scores
}

/**
 * Visible workouts whose stored load nobody can reach in that time, without hand-entered ones.
 * Those of Intervals.icu apart: their loads come from there, and can also be negative.
 */
export async function findImpossibleLoads(
  prisma: PrismaClient,
  userId: string,
  minLoad: number,
  fromIntervals = false
) {
  const mergedScores = await findMergedScores(prisma, userId, minLoad)
  const refusedFields = (
    w: Parameters<typeof refusedEffortFields>[0] & { id: string; trainingLoad: number | null }
  ) => {
    // With a training load, the provider sent the others too
    const scores = w.trainingLoad
      ? []
      : (mergedScores.get(w.id) ?? []).filter((s) => isImplausibleEffortScore(s, w.durationSec))
    const merged = (['tss', 'trimp'] as const).filter(
      (field) => w[field] !== null && scores.includes(Math.round(w[field]))
    )
    return merged.length > 0 ? merged : refusedEffortFields(w)
  }
  const workouts = await prisma.workout.findMany({
    where: {
      userId,
      isDuplicate: false,
      source: fromIntervals ? 'intervals' : { not: 'intervals' },
      durationSec: { gt: 0 },
      ...(fromIntervals
        ? {
            OR: [{ gte: minLoad }, { lt: 0 }].flatMap((load) => [
              { tss: load },
              { trainingLoad: load }
            ])
          }
        : {
            OR: [
              { tss: { gte: minLoad } },
              { tss: { lt: 0 } },
              // Without a load, trimp counts
              { tss: null, trimp: { gte: minLoad } }
            ]
          })
    },
    select: { id: true, type: true, durationSec: true, elapsedTimeSec: true, ...EDIT_SELECT },
    orderBy: { date: 'asc' }
  })
  return (
    workouts
      // The import of Intervals.icu goes by the longest time too, see readIntervalsLoad.
      .map(({ elapsedTimeSec, ...w }) => ({
        ...w,
        durationSec: fromIntervals ? Math.max(w.durationSec, elapsedTimeSec ?? 0) : w.durationSec,
        refused: refusedFields(w)
      }))
      .filter((w) => {
        const fields: string[] = impossibleLoadFields(w, w.durationSec)
        const isImpossible =
          fields.includes('tss') ||
          w.refused.includes('tss') ||
          (w.tss === null && w.refused.includes('trimp')) ||
          (fromIntervals && fields.includes('trainingLoad'))
        return isImpossible && !hasEditedTss(w)
      })
  )
}

const impossibleLoadsCommand = new Command('impossible-loads')

addRepairOptions(impossibleLoadsCommand)
  .description('Recalculate stored training loads that nobody can reach')
  .option('--user <email_or_id>', 'Only this account')
  .option('--intervals', 'The workouts of Intervals.icu instead of all others')
  .option('--min-load <number>', 'Only workouts with at least this load', '100')
  .option('--expect <number>', 'With --apply: how many workouts the dry run listed')
  .addHelpText(
    'after',
    `
Such loads come from a threshold power that is far too low. The new load uses the threshold power
of the workout's day, and heart rate where power still gives an impossible one. Use the code of the
running release, or a sync can calculate the old values again.

Negative loads are recalculated as well, and effort scores of Strava above 150 per hour, which
heart rate replaces. That includes workouts of other sources that took over the score of a hidden
copy from Strava. Run this before "repeated-uploads --all-sources".

With --intervals it covers the loads that Intervals.icu sent. They are removed and calculated from the recording. Run this only with a release that contains CW-1366, or the next
sync brings them back.

Loads entered by the athlete never change. Fitness and fatigue of each changed account are
recalculated as a whole. --apply needs --expect and stops if the number of workouts is
another one. It saves the old values to a file in backups/, or to --undo-file.

If a run is interrupted, fitness and fatigue of its last account are out of date. Run it again for
that account with --user and the number that a new dry run shows, also if that is 0: this
recalculates them. Then run it again for the others.
With --intervals, first undo the workout at which it stopped, which can be without a load:
--restore <file> --include-unfinished --user <id> --apply. Each run has its own undo file; to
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
      const fromIntervals = Boolean(options.intervals)
      const only = options.user
        ? await prisma.user.findFirst({
            where: { OR: [{ id: options.user }, { email: options.user }] },
            select: { id: true }
          })
        : undefined
      if (only === null) throw new Error('Account not found.')

      if (options.restore) {
        const steps = readLoadRepair(options.restore, 'impossible-loads', isProd)
        const own = steps.filter((step) => !only || step.userId === only.id)
        const includeUnfinished = Boolean(options.includeUnfinished)
        reportRestore(apply, await restoreLoads(prisma, own, { apply, includeUnfinished }))
        return
      }

      const users = await prisma.user.findMany({
        where: only ?? {
          workouts: { some: { source: fromIntervals ? 'intervals' : { not: 'intervals' } } }
        },
        select: { id: true, ftp: true },
        orderBy: { id: 'asc' }
      })
      const accounts = []
      for (const { id, ftp } of users) {
        const workouts = await findImpossibleLoads(prisma, id, minLoad, fromIntervals)
        // The account that was asked for also without any, to finish an interrupted run
        if (workouts.length > 0 || only) accounts.push({ id, ftp, workouts })
      }
      const total = accounts.reduce((sum, { workouts }) => sum + workouts.length, 0)

      if (!apply) {
        for (const { id, ftp, workouts } of accounts) {
          console.log(`Account ${id}, threshold power in the profile: ${ftp ?? 'none'}`)
          for (const w of workouts) {
            console.log(
              `  ${w.id}: ${w.source} ${w.type}, ${w.durationSec} s, load ${w.tss ?? w.trainingLoad ?? w.trimp}`
            )
          }
        }
        console.log(chalk.green(`Workouts to recalculate: ${total}`))
        return
      }
      if (String(total) !== options.expect.trim()) {
        throw new Error(`Found ${total} workouts, not ${options.expect}. Nothing changed.`)
      }
      const undo = new RepairUndoFile<LoadRepairStep>('impossible-loads', isProd, options.undoFile)
      console.log(`Undo file, keep it: ${undo.path}`)
      const sum = { changed: 0, skipped: 0, stillImpossible: 0, failed: 0 }
      const staleLoads: string[] = []
      for (const { id, workouts } of accounts) {
        console.log(`Account ${id}`)
        const result = await recalculateLoads(prisma, id, workouts, {
          undo,
          // normalizeTSS would keep the load of Intervals.icu
          force: !fromIntervals,
          clearFirst: fromIntervals,
          // The rest of the account can still be wrong, but this only brings it closer
          allowImplausible: true,
          verbose: true
        })
        for (const key of Object.keys(sum) as (keyof typeof sum)[]) sum[key] += result[key]
        if (result.fitnessFailed) staleLoads.push(id)
      }
      console.log(
        chalk.green(
          `Done. Changed: ${sum.changed} of ${total}, skipped: ${sum.skipped}, still impossible: ${sum.stillImpossible}, failed: ${sum.failed}`
        )
      )
      if (staleLoads.length > 0) {
        console.error(
          chalk.red(`Fitness to recalculate with "backfill fitness": ${staleLoads.join(', ')}`)
        )
      }
      if (sum.failed || sum.stillImpossible || sum.skipped || staleLoads.length > 0) {
        process.exitCode = 1
      }
    })
  })

export default impossibleLoadsCommand
