import { Command } from 'commander'
import chalk from 'chalk'
import type { PrismaClient } from '@prisma/client'
import {
  deduplicationService,
  type DuplicateGroup
} from '../../server/utils/services/deduplicationService'
import { attachStreamsToWorkouts } from '../../server/utils/repositories/workoutStreamRepository'
import { recalculateStressAfterDate } from '../../server/utils/calculate-workout-stress'
import {
  attachRecordingSizes,
  compareRepeatedUploads,
  countSamples,
  coversRecording,
  groupByRecording,
  isEditedUpload
} from '../../server/utils/repeated-uploads'
import { loadWorkoutsToDeduplicate } from '../../server/utils/workouts-to-deduplicate'
import { findAccountId, linksOfMerge, restoreRun, withoutConsoleLog } from './hidden-duplicates'
import { readUndoFile, UndoFile, UndoFileError } from './hidden-duplicates-undo'
import { describeError, runRepair } from './repair-undo'

/** Copies of one recording have the same values here, apart from gaps that were filled later. */
const SAME_FIELDS = [
  'distanceMeters',
  'calories',
  'elevationGain',
  'averageHr',
  'maxHr',
  'averageWatts',
  'maxWatts'
] as const

const hasSameSummary = (copy: any, kept: any) =>
  SAME_FIELDS.every(
    (field) =>
      !copy[field] ||
      !kept[field] ||
      kept.manuallyEditedFields.includes(field) ||
      Math.abs(copy[field] - kept[field]) < 1
  )

/** Never hides what the athlete worked on, or more of a recording than the kept one has. */
const isCopyOf = (copy: any, kept: any) =>
  !isEditedUpload(copy) &&
  hasSameSummary(copy, kept) &&
  coversRecording(kept, copy) &&
  (isEditedUpload(kept) ||
    ((!copy.averageHr || kept.averageHr || kept.recording?.heartRate > 0) &&
      (!copy.averageWatts || kept.averageWatts || kept.recording?.power > 0)))

/** Whether anything about the workouts is different from when they were read. */
async function hasChangedSince(prisma: PrismaClient, workouts: any[]): Promise<boolean> {
  const current = await prisma.workout.findMany({
    where: { id: { in: workouts.map((w) => w.id) } },
    select: { id: true, updatedAt: true }
  })
  const times = new Map(current.map((w) => [w.id, w.updatedAt.getTime()]))
  return workouts.some((w) => times.get(w.id) !== w.updatedAt.getTime())
}

/** Visible uploads with the same start and duration, as groups of which one workout stays. */
export async function findRepeatedUploads(
  prisma: PrismaClient,
  userId: string
): Promise<{ groups: DuplicateGroup[]; kept: number }> {
  const visibleUploads = { userId, source: 'fit_file', isDuplicate: false } as const
  const keys = await prisma.workout.groupBy({
    by: ['date', 'durationSec'],
    where: visibleUploads,
    having: { id: { _count: { gt: 1 } } },
    orderBy: { date: 'asc' }
  })

  const groups: DuplicateGroup[] = []
  let kept = 0
  for (const { date, durationSec } of keys) {
    const records = await prisma.workout.findMany({
      where: { ...visibleUploads, date, durationSec },
      omit: { rawJson: true, aiAnalysis: true, aiAnalysisJson: true, summaryPolyline: true },
      include: { exercises: { select: { id: true } } },
      orderBy: { createdAt: 'asc' }
    })
    if (records.length < 2) continue // changed meanwhile
    const workouts = await attachRecordingSizes(
      prisma,
      await attachStreamsToWorkouts(records, { fields: [] }),
      records.map((w) => w.id)
    )
    let grouped = 0
    // The deduplication decides which ones belong together and which one has the most data.
    for (const group of deduplicationService.findDuplicateGroups(workouts)) {
      let rest = [...group.workouts].sort(
        (a, b) =>
          compareRepeatedUploads(a, b) ||
          Number(b.id === group.bestWorkoutId) - Number(a.id === group.bestWorkoutId)
      )
      // Uploads that only look alike can have copies of their own.
      while (rest.length > 0) {
        const [best, ...others] = rest
        const copies = others.filter((w) => isCopyOf(w, best))
        rest = others.filter((w) => !copies.includes(w))
        if (copies.length === 0) continue
        grouped += copies.length + 1
        groups.push({
          workouts: [best, ...copies],
          bestWorkoutId: best.id,
          toDelete: copies.map((w) => w.id)
        })
      }
    }
    kept += workouts.length - grouped
  }
  return { groups, kept }
}

/**
 * Visible workouts that count one activity twice. A sync merges only recent ones, see
 * compareAgainSince.
 */
export async function findDoubledWorkouts(
  prisma: PrismaClient,
  userId: string
): Promise<{ groups: DuplicateGroup[]; kept: number }> {
  // Read first, so that a change while the rest is loading is noticed
  const visible = await prisma.workout.findMany({
    where: { userId, isDuplicate: false },
    select: { id: true, updatedAt: true }
  })
  if (visible.length < 2) return { groups: [], kept: 0 }
  const updatedAt = new Map(visible.map((w) => [w.id, w.updatedAt]))
  const found = await groupByRecording(
    prisma,
    await loadWorkoutsToDeduplicate(prisma, userId),
    (all) => deduplicationService.findDuplicateGroups(all, { onlyDoubled: true })
  )
  // A merge would take what the athlete wrote or corrected out of view
  const hidesEdited = (group: DuplicateGroup) =>
    group.workouts.some((w) => group.toDelete.includes(w.id) && isEditedUpload(w))
  // The merge moves a recording only to a workout that has none
  const losesRecording = (group: DuplicateGroup) => {
    const best = group.workouts.find((w) => w.id === group.bestWorkoutId)
    return countSamples(best) > 0 && group.workouts.some((w) => !coversRecording(best, w))
  }
  const isHeld = (group: DuplicateGroup) => hidesEdited(group) || losesRecording(group)
  const groups = found
    .filter((group) => group.workouts.every((w) => updatedAt.has(w.id)) && !isHeld(group))
    .map((group) => ({
      ...group,
      workouts: group.workouts.map((w) => ({ ...w, updatedAt: updatedAt.get(w.id) }))
    }))
  const kept = found.filter(isHeld).reduce((sum, { workouts }) => sum + workouts.length, 0)
  return { groups, kept }
}

const describeWorkout = (w: any) =>
  `${w.id} (${w.date.toISOString()}, ${w.source} ${w.type}, ${w.durationSec} s, ${Math.round(w.distanceMeters ?? 0)} m, ${countSamples(w)} samples)`

/** Hides the copies of one account, then recalculates its fitness from the first of them on. */
export async function hideRepeatedUploads(
  prisma: PrismaClient,
  userId: string,
  groups: DuplicateGroup[],
  undoFile: UndoFile
) {
  const result = { hidden: 0, skipped: 0, failed: 0, loadsFailed: false }
  let earliest: Date | null = null
  try {
    for (const group of groups) {
      const label = `${group.bestWorkoutId} and ${group.toDelete.length} copies`
      try {
        const isDone =
          !(await hasChangedSince(prisma, group.workouts)) &&
          (await undoFile.record(
            prisma,
            userId,
            group.workouts.map((w) => w.id),
            linksOfMerge(group),
            () => {
              for (const { date } of group.workouts) {
                if (!earliest || date < earliest) earliest = date
              }
              return withoutConsoleLog(
                async () => !(await deduplicationService.mergeDuplicateGroup(group)).skipped
              )
            }
          ))
        if (isDone) result.hidden += group.toDelete.length
        else {
          result.skipped++
          console.log(chalk.yellow(`  skipped, changed meanwhile: ${label}`))
        }
      } catch (error) {
        if (error instanceof UndoFileError) throw error
        result.failed++
        console.error(chalk.red(`  failed (${describeError(error)}): ${label}`))
      }
    }
  } finally {
    // Also after a stop, because the copies hidden so far no longer count
    if (earliest) {
      const from: Date = earliest
      try {
        await withoutConsoleLog(() => recalculateStressAfterDate(userId, from))
      } catch (error) {
        result.loadsFailed = true
        console.error(chalk.red(`  fitness and fatigue not recalculated (${describeError(error)})`))
      }
    }
  }
  return result
}

const repeatedUploadsCommand = new Command('repeated-uploads')

repeatedUploadsCommand
  .description('Hide workouts that were uploaded as a FIT file more than once')
  .option('--prod', 'Use production database')
  .option('--user <email_or_id>', 'Only this account')
  .option('--all-sources', 'Activities that several sources sent, instead of repeated uploads')
  .option('--expect <number>', 'With --apply: how many copies the dry run listed')
  .option('--undo-file <path>', 'Where --apply saves the old state, otherwise in backups/')
  .option('--restore <path>', 'Undo a run from its undo file (only lists it without --apply)')
  .option('--apply', 'Write the changes (without it, only list them)')
  .addHelpText(
    'after',
    `
Covers visible uploads of one account that have the same start, duration and summary. One of them
stays, if possible one with a GPS track. The others are linked to it, and nothing is deleted.
Uploads with another summary, or with more heart rate, power or track, keep one upload each.
Uploads that the athlete separated, corrected or wrote about, and other sources stay as they are.

With --all-sources it covers activities that are visible twice, such as an upload and the same
activity from Garmin. The two have a similar sport, distance and duration, and they overlap, or their
starts differ by a time zone. Both stay if each has a part of the recording that the other lacks.
After each sync the app does this for the last 30 days itself, and leaves older activities alone. Run
"impossible-loads" first, or a wrong load can move to the workout that stays.

A comparison with the plan is worked out again if the workout that stays gets new data.

Fitness and fatigue of each changed account are recalculated from the first hidden copy on. They
fall, because each copy counted, or rise where the stored values were out of date. The undo file
doesn't have the old values: restoring a run works them out again.
--apply needs --expect and stops if the number of copies is another one. It saves the state before
each change to a file in backups/, or to --undo-file; keep it.

An interrupted run can be repeated with the number that a new dry run shows. If it was stopped by
force, run "backfill fitness" afterwards. Each run has its own undo file; to undo several, restore
the last one first. What a sync or the athlete changed since the run stays.
Of a step at which the run was stopped by force, only the links can be restored.
`
  )
  .action(async (options) => {
    if (options.apply && !options.restore && options.expect === undefined) {
      console.error(chalk.red('--apply needs --expect with the number from the dry run.'))
      process.exit(1)
    }
    await runRepair(options, async (prisma, isProd, apply) => {
      const onlyId = options.user && (await findAccountId(prisma, options.user))
      if (options.user && !onlyId) throw new Error('Account not found.')

      if (options.restore) {
        const undo = readUndoFile(options.restore)
        if (undo.isProd !== isProd) {
          throw new Error(`That run was ${undo.isProd ? '' : 'not '}on production.`)
        }
        const steps = undo.steps.filter((step) => !onlyId || step.userId === onlyId)
        if (!(await restoreRun(prisma, steps, apply))) process.exitCode = 1
        return
      }

      const users = await prisma.user.findMany({
        where: onlyId
          ? { id: onlyId }
          : {
              workouts: {
                some: { isDuplicate: false, ...(!options.allSources && { source: 'fit_file' }) }
              }
            },
        select: { id: true },
        orderBy: { id: 'asc' }
      })
      const accounts = []
      let total = 0
      for (const { id } of users) {
        const { groups, kept } = options.allSources
          ? await findDoubledWorkouts(prisma, id)
          : await findRepeatedUploads(prisma, id)
        if (groups.length + kept === 0) continue
        const copies = groups.reduce((sum, { toDelete }) => sum + toDelete.length, 0)
        total += copies
        accounts.push({ id, groups })
        console.log(
          `Account ${id}: ${copies} copies of ${groups.length} workouts, ${kept} alike but not the same`
        )
        if (!apply) {
          for (const { workouts, bestWorkoutId, toDelete } of groups) {
            console.log(
              options.allSources
                ? `  ${workouts.map(describeWorkout).join(' <- ')}`
                : `  ${bestWorkoutId} <- ${toDelete.length}, such as ${toDelete[0]}`
            )
          }
        }
      }
      if (!apply) {
        console.log(chalk.green(`Copies to hide: ${total}`))
        return
      }
      if (String(total) !== options.expect.trim()) {
        throw new Error(`Found ${total} copies, not ${options.expect}. Nothing changed.`)
      }

      const time = new Date().toISOString().replace(/[:.]/g, '-')
      const undoFile = new UndoFile(
        options.undoFile ?? `backups/repeated-uploads-${time}.jsonl`,
        isProd
      )
      console.log(`Undo file, keep it: ${undoFile.path}`)
      const sum = { hidden: 0, skipped: 0, failed: 0 }
      const staleLoads: string[] = []
      for (const { id, groups } of accounts) {
        const result = await hideRepeatedUploads(prisma, id, groups, undoFile)
        for (const key of Object.keys(sum) as (keyof typeof sum)[]) sum[key] += result[key]
        if (result.loadsFailed) staleLoads.push(id)
        console.log(`Account ${id}: ${result.hidden} copies hidden`)
      }
      console.log(
        chalk.green(
          `Done. Copies hidden: ${sum.hidden} of ${total}, groups skipped: ${sum.skipped}, failed: ${sum.failed}`
        )
      )
      if (staleLoads.length > 0) {
        console.error(
          chalk.red(`Fitness to recalculate with "backfill fitness": ${staleLoads.join(', ')}`)
        )
      }
      if (sum.skipped || sum.failed || staleLoads.length > 0) process.exitCode = 1
    })
  })

export default repeatedUploadsCommand
