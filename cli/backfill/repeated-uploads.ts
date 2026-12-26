import { Command } from 'commander'
import chalk from 'chalk'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  deduplicationService,
  type DuplicateGroup
} from '../../server/utils/services/deduplicationService'
import { attachStreamsToWorkouts } from '../../server/utils/repositories/workoutStreamRepository'
import { recalculateStressAfterDate } from '../../server/utils/calculate-workout-stress'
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

/** Whether the athlete put something into it that a merge would not keep in view. */
const isEdited = (workout: any) =>
  workout.manuallyEditedFields.length > 0 ||
  Boolean(workout.notes || workout.feedback || workout.feedbackText)

/** What the athlete worked on stays in any case, otherwise a copy with more sensors does too. */
const isCopyOf = (copy: any, kept: any) =>
  !isEdited(copy) &&
  hasSameSummary(copy, kept) &&
  (isEdited(kept) ||
    ((!copy.averageHr || kept.averageHr) && (!copy.averageWatts || kept.averageWatts)))

/** The workouts whose recording has a GPS track. */
async function findWithTrack(prisma: PrismaClient, ids: string[]): Promise<Set<string>> {
  const rows = await prisma.$queryRaw<{ workoutId: string }[]>`
    SELECT "workoutId" FROM "WorkoutStreamV2"
    WHERE "workoutId" IN (${Prisma.join(ids)}) AND cardinality("lat") > 0
    UNION
    SELECT "workoutId" FROM "WorkoutStream"
    WHERE "workoutId" IN (${Prisma.join(ids)})
      AND jsonb_typeof("latlng") = 'array' AND "latlng" <> '[]'::jsonb
  `
  return new Set(rows.map(({ workoutId }) => workoutId))
}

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
    const workouts = await attachStreamsToWorkouts(records, { fields: [] })
    const withTrack = await findWithTrack(
      prisma,
      workouts.map((w) => w.id)
    )
    // A merge doesn't move the track, and what the athlete corrected or wrote about stays visible.
    const rank = (w: any) => (isEdited(w) ? 2 : withTrack.has(w.id) ? 1 : 0)
    let grouped = 0
    // The deduplication decides which ones belong together and which one has the most data.
    for (const group of deduplicationService.findDuplicateGroups(workouts)) {
      let rest = [...group.workouts].sort(
        (a, b) =>
          rank(b) - rank(a) ||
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
              const { date } = group.workouts[0]
              if (!earliest || date < earliest) earliest = date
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
  .option('--expect <number>', 'With --apply: how many copies the dry run listed')
  .option('--undo-file <path>', 'Where --apply saves the old state, otherwise in backups/')
  .option('--restore <path>', 'Undo a run from its undo file (only lists it without --apply)')
  .option('--apply', 'Write the changes (without it, only list them)')
  .addHelpText(
    'after',
    `
Covers visible uploads of one account that have the same start, duration and summary. One of them
stays, if possible one with a GPS track. The others are linked to it, and nothing is deleted.
Uploads with another summary keep one upload each. Uploads that the athlete separated, corrected
or wrote about, and other sources stay as they are.
A comparison with the plan is worked out again if the workout that stays gets new data.

Fitness and fatigue of each changed account are recalculated and fall, because each copy counted.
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
          : { workouts: { some: { source: 'fit_file', isDuplicate: false } } },
        select: { id: true },
        orderBy: { id: 'asc' }
      })
      const accounts = []
      let total = 0
      for (const { id } of users) {
        const { groups, kept } = await findRepeatedUploads(prisma, id)
        if (groups.length + kept === 0) continue
        const copies = groups.reduce((sum, { toDelete }) => sum + toDelete.length, 0)
        total += copies
        accounts.push({ id, groups })
        console.log(
          `Account ${id}: ${copies} copies of ${groups.length} workouts, ${kept} alike but not the same`
        )
        if (!apply) {
          for (const { bestWorkoutId, toDelete } of groups) {
            console.log(`  ${bestWorkoutId} <- ${toDelete.length}, such as ${toDelete[0]}`)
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
