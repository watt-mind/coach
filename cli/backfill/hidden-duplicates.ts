import { Command } from 'commander'
import chalk from 'chalk'
import 'dotenv/config'
import { Prisma, PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import pg from 'pg'
import {
  deduplicationService,
  type DuplicateGroup,
  type HiddenWorkoutIssue
} from '../../server/utils/services/deduplicationService'
import { attachStreamsToWorkouts } from '../../server/utils/repositories/workoutStreamRepository'
import { recalculateStressAfterDate } from '../../server/utils/calculate-workout-stress'
import {
  readUndoFile,
  Restorer,
  UndoFile,
  UndoFileError,
  type UndoStep
} from './hidden-duplicates-undo'

const DEFAULT_BATCH_SIZE = 100
/** Linking to a copy can, rarely, bring two separate recordings together again. */
const MAX_PASSES = 5
/** Automatic AI analysis looks back 30 days. */
const AUTOMATIC_ANALYSIS_MS = 31 * 24 * 60 * 60 * 1000

/** Enough to find the affected workouts, without loading whole histories for every account. */
const MATCHING_FIELDS = {
  id: true,
  source: true,
  externalId: true,
  title: true,
  type: true,
  date: true,
  durationSec: true,
  distanceMeters: true,
  isDuplicate: true,
  duplicateOf: true,
  separatedFromIds: true
} as const

type AccountResult = {
  issues: Partial<Record<HiddenWorkoutIssue, number>>
  shown: number
  linked: number
  /** Visible now, and hidden behind a copy or its parts by the repair. */
  hidden: number
  held: number
  skipped: number
  failed: number
  remaining: number
  loadsFailed: boolean
}

/** The merge code logs workout titles, which must not end up in the output of this command. */
export async function withoutConsoleLog<T>(run: () => Promise<T>): Promise<T> {
  const { log } = console
  console.log = () => {}
  try {
    return await run()
  } finally {
    console.log = log
  }
}

/** Names the error only, because database messages can contain values. */
function describeError(error: unknown): string {
  const { name, code } = (error ?? {}) as { name?: string; code?: string }
  return [name, code].filter(Boolean).join(' ') || 'unknown error'
}

/** Adds what names the parts of a Garmin triathlon, without loading every activity summary. */
async function withGarminParents<T extends { id: string }>(
  prisma: PrismaClient,
  userId: string,
  workouts: T[]
): Promise<T[]> {
  const parts = await prisma.workout.findMany({
    where: {
      userId,
      source: 'garmin',
      rawJson: { path: ['parentSummaryId'], not: Prisma.AnyNull }
    },
    select: { id: true, rawJson: true }
  })
  const rawJsonById = new Map(parts.map((part) => [part.id, part.rawJson]))
  return workouts.map((w) => (rawJsonById.has(w.id) ? { ...w, rawJson: rawJsonById.get(w.id) } : w))
}

async function loadPlan(prisma: PrismaClient, userId: string) {
  // Groups depend on the order: use the one of the deduplication task.
  const orderBy = { date: 'desc' } as const
  const light = await prisma.workout.findMany({
    where: { userId },
    select: MATCHING_FIELDS,
    orderBy
  })
  const { issues } = deduplicationService.planDuplicateRepair(
    await withGarminParents(prisma, userId, light)
  )
  if (issues.length === 0) return null

  const records = await prisma.workout.findMany({
    where: { userId },
    omit: { rawJson: true, aiAnalysis: true, aiAnalysisJson: true, summaryPolyline: true },
    include: { exercises: { select: { id: true } } },
    orderBy
  })
  const workouts = await withGarminParents(
    prisma,
    userId,
    await attachStreamsToWorkouts(records, { fields: [] })
  )
  const plan = deduplicationService.planDuplicateRepair(workouts)
  return { ...plan, workoutsById: new Map(workouts.map((w) => [w.id, w])) }
}

type LoadedPlan = NonNullable<Awaited<ReturnType<typeof loadPlan>>>
type LoadedWorkout = Pick<
  LoadedPlan['workoutsById'] extends Map<string, infer W> ? W : never,
  'id' | 'date' | 'isDuplicate' | 'duplicateOf'
>

/** Hidden workouts that the group makes visible. */
function shownByMerge(group: DuplicateGroup, workoutsById: LoadedPlan['workoutsById']): string[] {
  const winner = group.keepWinnerHidden ? [] : [group.bestWorkoutId]
  return [...winner, ...(group.toShow ?? [])].filter((id) => workoutsById.get(id)?.isDuplicate)
}

/** The links that a merge sets. */
function linksOfMerge(group: DuplicateGroup) {
  const visible = [
    ...(group.keepWinnerHidden ? [] : [group.bestWorkoutId]),
    ...(group.toShow ?? [])
  ].map((id) => ({ id, isDuplicate: false, duplicateOf: null }))
  const hidden = group.toDelete.map((id) => ({
    id,
    isDuplicate: true,
    duplicateOf: group.bestWorkoutId
  }))
  return [...visible, ...hidden]
}

/** Whether a sync, a deduplication or the athlete changed one of the links in the meantime. */
async function hasChanged(prisma: PrismaClient, workouts: LoadedWorkout[]): Promise<boolean> {
  const current = await prisma.workout.findMany({
    where: { id: { in: workouts.map((w) => w.id) } },
    select: { id: true, isDuplicate: true, duplicateOf: true }
  })
  const currentById = new Map(current.map((w) => [w.id, w]))
  return workouts.some((w) => {
    const now = currentById.get(w.id)
    return now?.isDuplicate !== w.isDuplicate || now.duplicateOf !== w.duplicateOf
  })
}

/** Keeps the next sync from analyzing restored workouts. The athlete can still ask for it. */
async function skipAutomaticAnalysis(prisma: PrismaClient, userId: string, ids: string[]) {
  await prisma.workout.updateMany({
    where: {
      id: { in: ids },
      userId,
      date: { gte: new Date(Date.now() - AUTOMATIC_ANALYSIS_MS) },
      OR: [{ aiAnalysisStatus: null }, { aiAnalysisStatus: { in: ['NOT_STARTED', 'FAILED'] } }]
    },
    data: { aiAnalysisStatus: 'SKIPPED_RESTORED' }
  })
}

export async function repairAccount(
  prisma: PrismaClient,
  userId: string,
  apply: boolean,
  /** Required to write: what is not saved cannot be undone. */
  undoFile?: UndoFile
): Promise<AccountResult | null> {
  if (apply && !undoFile) throw new Error('An undo file is required.')
  let plan = await loadPlan(prisma, userId)
  if (!plan || plan.merges.length + plan.toShow.length + plan.held.length === 0) return null

  const result: AccountResult = {
    issues: {},
    shown: 0,
    linked: 0,
    hidden: 0,
    held: 0,
    skipped: 0,
    failed: 0,
    remaining: 0,
    loadsFailed: false
  }
  for (const { issue } of plan.issues) result.issues[issue] = (result.issues[issue] ?? 0) + 1
  console.log(chalk.cyan(`Account ${userId}`))
  let { held } = plan

  let earliest: Date | null = null
  for (let pass = 1; plan && pass <= MAX_PASSES; pass++) {
    const { merges, toShow, workoutsById } = plan
    if (merges.length === 0 && toShow.length === 0) break
    const failuresBefore = result.failed + result.skipped

    const steps = [
      ...merges.map((group) => ({
        label: `${group.bestWorkoutId} <- ${group.toDelete.join(', ')}`,
        ids: [...group.workouts.map((w) => w.id as string), ...(group.toShow ?? [])],
        shown: shownByMerge(group, workoutsById),
        linked: group.toDelete.length,
        hides: group.toDelete.filter((id) => !workoutsById.get(id)!.isDuplicate),
        links: linksOfMerge(group),
        run: async () => !(await deduplicationService.mergeDuplicateGroup(group)).skipped
      })),
      ...toShow.map((id) => ({
        label: `${id} (no copy)`,
        ids: [id],
        shown: [id],
        linked: 0,
        hides: [] as string[],
        links: [{ id, isDuplicate: false, duplicateOf: null }],
        run: async () => {
          const { count } = await prisma.workout.updateMany({
            where: {
              id,
              userId,
              isDuplicate: true,
              duplicateOf: workoutsById.get(id)!.duplicateOf
            },
            data: { isDuplicate: false, duplicateOf: null }
          })
          return count === 1
        }
      }))
    ]

    for (const step of steps) {
      const workouts = step.ids.map((id) => workoutsById.get(id)!)
      if (apply) {
        try {
          if (await hasChanged(prisma, workouts)) {
            result.skipped++
            console.log(chalk.yellow(`  skipped, changed meanwhile: ${step.label}`))
            continue
          }
          const isDone = await undoFile!.record(prisma, userId, step.ids, step.links, async () => {
            // First, so that a sync never finds a restored workout waiting for its analysis.
            await skipAutomaticAnalysis(prisma, userId, step.shown)
            return withoutConsoleLog(step.run)
          })
          if (!isDone) {
            result.skipped++
            console.log(chalk.yellow(`  skipped, changed meanwhile: ${step.label}`))
            continue
          }
        } catch (error) {
          if (error instanceof UndoFileError) throw error
          result.failed++
          console.error(chalk.red(`  failed (${describeError(error)}): ${step.label}`))
          continue
        }
        for (const { date } of workouts) if (!earliest || date < earliest) earliest = date
      }
      result.shown += step.shown.length
      result.linked += step.linked
      result.hidden += step.hides.length
      console.log(`  ${step.label}`)
      for (const id of step.hides) console.log(`    visible now, will be hidden: ${id}`)
    }

    if (!apply || result.failed + result.skipped > failuresBefore) break
    plan = await loadPlan(prisma, userId)
  }

  if (apply) {
    const left = await loadPlan(prisma, userId)
    result.remaining = left ? left.merges.length + left.toShow.length : 0
    held = left?.held ?? []
  }
  result.held = held.length
  for (const id of held) console.log(chalk.yellow(`  held back, looks like a double: ${id}`))
  if (earliest) {
    try {
      await withoutConsoleLog(() => recalculateStressAfterDate(userId, earliest!))
    } catch (error) {
      result.loadsFailed = true
      console.error(chalk.red(`  fitness and fatigue not recalculated (${describeError(error)})`))
    }
  }
  return result
}

const hiddenDuplicatesCommand = new Command('hidden-duplicates')

async function findAccountId(prisma: PrismaClient, emailOrId: string): Promise<string | null> {
  const user = await prisma.user.findUnique({
    where: emailOrId.includes('@') ? { email: emailOrId } : { id: emailOrId },
    select: { id: true }
  })
  return user?.id ?? null
}

/** Undoes a run, last step first. Returns whether everything could be restored. */
export async function restoreRun(
  prisma: PrismaClient,
  steps: UndoStep[],
  apply: boolean
): Promise<boolean> {
  const counts = { restored: 0, partly: 0, already: 0, changed: 0, failed: 0 }
  const restorer = new Restorer(prisma, apply)
  const queue = [...steps].reverse()
  let earliest: Date | null = null
  for (const [index, step] of queue.entries()) {
    const label = step.before.workouts.map((w) => w.id).join(', ')
    try {
      const outcome = await restorer.restore(step)
      counts[outcome]++
      if (outcome === 'changed') console.log(chalk.yellow(`  left, changed since: ${label}`))
      if (outcome === 'partly') console.log(chalk.yellow(`  only the links: ${label}`))
      if (outcome === 'restored') console.log(`  ${label}`)
      // Also for steps that an interrupted restore had finished
      if (outcome !== 'changed') {
        for (const { date } of step.before.workouts) {
          if (!earliest || new Date(date) < earliest) earliest = new Date(date)
        }
      }
    } catch (error) {
      counts.failed++
      console.error(chalk.red(`  failed (${describeError(error)}): ${label}`))
    }

    // The steps of an account follow each other
    if (queue[index + 1]?.userId === step.userId) continue
    if (apply && earliest) {
      try {
        const from: Date = earliest
        await withoutConsoleLog(() => recalculateStressAfterDate(step.userId, from))
      } catch (error) {
        counts.failed++
        console.error(
          chalk.red(
            `Fitness and fatigue of ${step.userId} not recalculated (${describeError(error)})`
          )
        )
      }
    }
    earliest = null
  }
  console.log(`Steps ${apply ? 'restored' : 'to restore'}: ${counts.restored}`)
  console.log(`Only the links, because the run was interrupted there: ${counts.partly}`)
  console.log(`Nothing to restore: ${counts.already}, changed since: ${counts.changed}`)
  console.log(`Failed: ${counts.failed}`)
  return counts.partly + counts.changed + counts.failed === 0
}

hiddenDuplicatesCommand
  .description(
    'Show workouts again that are hidden as duplicates while no visible copy stands for them'
  )
  .option('--prod', 'Use production database')
  .option('--user <email_or_id>', 'Only this account')
  .option('--batch-size <number>', 'Accounts to load per batch', String(DEFAULT_BATCH_SIZE))
  .option('--apply', 'Write the changes (without it, only list them)')
  .option('--undo-file <path>', 'Where --apply saves the state before each change')
  .option('--restore <path>', 'Undo a run from its undo file (only lists it without --apply)')
  .addHelpText(
    'after',
    `
Run it on production only after the release that contains CW-798 and CW-1181. The older
deduplication keeps hiding workouts, and would undo the repair.

Covers duplicate links that form a cycle, are missing or point to another account, and separate
recordings of one source that were merged. Other groups stay as they are. The output has ids and
counts only.

A workout that would show an activity a second time is left as it is and listed as held back: it
overlaps a visible workout, or is the same one with its start in a wrong time zone. If it has copies
that are hidden too, the next deduplication of the account can still show one of them.

With --apply it saves the state before each change to a file in backups/, or to --undo-file, and
prints its name. Keep that file. To undo the run, first look at what would be restored:
  pnpm cw:cli backfill hidden-duplicates --restore <file> [--prod]
and then add --apply. This restores the links between workouts, their values, planned workouts,
streams, exercises and records, and recalculates fitness and fatigue. What a sync or the athlete
changed since the run stays. Steps whose links changed since are left as they are and listed. If
the run was interrupted, only the links of its last step can be restored. It can
be repeated if it is interrupted itself. With --user it restores only that account.

Run it once, soon after that release. Two separate recordings of one source that an athlete merges
by hand look the same as those merged by the old rule, so a later run would show them again.

With --apply it also recalculates fitness and fatigue of each changed account. Weekly totals are
computed when shown. Restored workouts get no automatic AI analysis. Data that an earlier merge
copied or moved to another workout, such as streams, metrics or the link to a planned workout, is
not taken back: both recordings can then show the same planned workout.

If a run is interrupted, the last account may keep old fitness and fatigue values. This
recalculates them for all accounts: pnpm exec tsx scripts/recalculate-all-stress.ts [--prod]
`
  )
  .action(async (options) => {
    const isProd = Boolean(options.prod)
    const apply = Boolean(options.apply)
    const batchSize = Math.max(1, parseInt(options.batchSize, 10) || DEFAULT_BATCH_SIZE)

    const connectionString = isProd ? process.env.DATABASE_URL_PROD : process.env.DATABASE_URL
    if (!connectionString) {
      console.error(
        chalk.red(isProd ? 'DATABASE_URL_PROD is not defined.' : 'DATABASE_URL is not defined.')
      )
      process.exit(1)
    }
    console.log(
      isProd
        ? chalk.yellow('Using PRODUCTION database.')
        : chalk.blue('Using DEVELOPMENT database.')
    )
    console.log(apply ? 'Applying changes.' : 'Dry run, nothing is written. Use --apply to write.')

    // The services use the shared client, so point it at the chosen database.
    process.env.DATABASE_URL = connectionString
    const pool = new pg.Pool({ connectionString })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    globalThis.prismaGlobalV2 = prisma

    if (options.restore) {
      try {
        const undo = readUndoFile(options.restore)
        if (undo.isProd !== isProd) {
          throw new Error(`That run was ${undo.isProd ? '' : 'not '}on production.`)
        }
        const onlyUserId = options.user && (await findAccountId(prisma, options.user))
        if (options.user && !onlyUserId) throw new Error('User not found.')
        const steps = undo.steps.filter((step) => !onlyUserId || step.userId === onlyUserId)
        if (!(await restoreRun(prisma, steps, apply))) process.exitCode = 1
      } catch (error) {
        console.error(chalk.red(error instanceof Error ? error.message : describeError(error)))
        process.exitCode = 1
      } finally {
        await prisma.$disconnect()
        await pool.end()
      }
      return
    }

    let undoFile: UndoFile | undefined
    if (apply) {
      const startedAt = new Date().toISOString().replace(/[:.]/g, '-')
      undoFile = new UndoFile(
        options.undoFile ??
          `backups/hidden-duplicates-${isProd ? 'prod' : 'dev'}-${startedAt}.jsonl`,
        isProd
      )
      console.log(`Undo file: ${undoFile.path}`)
    }

    const totals = {
      accounts: 0,
      shown: 0,
      linked: 0,
      hidden: 0,
      held: 0,
      skipped: 0,
      failed: 0,
      remaining: 0
    }
    const issues: Partial<Record<HiddenWorkoutIssue, number>> = {}
    const changedAccounts: string[] = []
    const staleLoads: string[] = []

    try {
      let onlyUserId: string | undefined
      if (options.user) {
        const accountId = await findAccountId(prisma, options.user)
        if (!accountId) {
          console.error(chalk.red('User not found.'))
          process.exitCode = 1
          return
        }
        onlyUserId = accountId
      }

      let lastId = ''
      while (true) {
        const users = await prisma.user.findMany({
          where: {
            id: onlyUserId ? { equals: onlyUserId, gt: lastId } : { gt: lastId },
            workouts: { some: { isDuplicate: true } }
          },
          select: { id: true },
          orderBy: { id: 'asc' },
          take: batchSize
        })
        if (users.length === 0) break
        lastId = users.at(-1)!.id

        for (const { id } of users) {
          let result: AccountResult | null
          try {
            result = await repairAccount(prisma, id, apply, undoFile)
          } catch (error) {
            if (error instanceof UndoFileError) throw error
            totals.failed++
            console.error(chalk.red(`Account ${id} failed (${describeError(error)})`))
            continue
          }
          if (!result) continue

          totals.accounts++
          totals.shown += result.shown
          totals.linked += result.linked
          totals.hidden += result.hidden
          totals.held += result.held
          totals.skipped += result.skipped
          totals.failed += result.failed
          totals.remaining += result.remaining
          for (const [issue, count] of Object.entries(result.issues)) {
            issues[issue as HiddenWorkoutIssue] = (issues[issue as HiddenWorkoutIssue] ?? 0) + count
          }
          if (apply && result.shown + result.linked > 0) changedAccounts.push(id)
          if (result.loadsFailed) staleLoads.push(id)
          console.log(
            `  ${JSON.stringify(result.issues)}: ${result.shown} to show, ${result.linked} linked to a copy, ${result.held} held back`
          )
        }
      }

      console.log(chalk.green(`\n${apply ? 'Done.' : 'Dry run complete.'}`))
      console.log(`Accounts affected: ${totals.accounts}`)
      console.log(`Hidden workouts by issue: ${JSON.stringify(issues)}`)
      console.log(`Workouts ${apply ? 'shown' : 'to show'} again: ${totals.shown}`)
      console.log(`Copies ${apply ? 'linked' : 'to link'} to a visible workout: ${totals.linked}`)
      console.log(
        `Visible workouts ${apply ? 'hidden' : 'to hide'}, for a copy or the parts of a multisport activity: ${totals.hidden}`
      )
      console.log(`Held back, because they look like a double: ${totals.held}`)
      if (apply) {
        console.log(`Skipped (changed meanwhile): ${totals.skipped}, failed: ${totals.failed}`)
        console.log(`Groups that still need a repair: ${totals.remaining}`)
        console.log(
          `Fitness and fatigue recalculated for ${changedAccounts.length - staleLoads.length} accounts.`
        )
      }
      if (undoFile) console.log(`Undo file, keep it: ${undoFile.path}`)
      if (changedAccounts.length > 0) {
        console.log('Personal bests are not updated here. If wanted, run per account:')
        console.log(
          `  pnpm cw:cli backfill personal-bests --user-id <account id>${isProd ? ' --prod' : ''}`
        )
      }
      if (staleLoads.length > 0) {
        console.error(chalk.red(`Loads still to recalculate: ${staleLoads.join(', ')}`))
        console.error(
          `  pnpm exec tsx scripts/recalculate-all-stress.ts${isProd ? ' --prod' : ''}   # all accounts`
        )
      }
      if (totals.failed > 0 || staleLoads.length > 0) process.exitCode = 1
    } catch (error) {
      const reason = error instanceof UndoFileError ? error.message : describeError(error)
      console.error(chalk.red(`Repair stopped (${reason})`))
      if (undoFile) {
        console.error(`Undo file of what was done: ${undoFile.path}`)
        console.error(
          'Fitness and fatigue can be out of date now. --restore recalculates them, or:'
        )
        console.error(
          `  pnpm exec tsx scripts/recalculate-all-stress.ts${isProd ? ' --prod' : ''}   # all accounts`
        )
      }
      process.exitCode = 1
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

export default hiddenDuplicatesCommand
