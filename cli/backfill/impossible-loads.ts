import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Command } from 'commander'
import chalk from 'chalk'
import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import pg from 'pg'
import { normalizeTSS } from '../../server/utils/normalize-tss'
import { isImplausiblePowerTSS } from '../../server/utils/power-metrics'
import { hasEditedTss } from '../../server/utils/workout-edits'
import { recalculateStressAfterDate } from '../../server/utils/calculate-workout-stress'
import { withoutConsoleLog } from './hidden-duplicates'

/** What normalizeTSS can write to a workout. */
const LOAD_SELECT = { tss: true, tssEstimate: true, hrLoad: true } as const
const EDIT_SELECT = { ...LOAD_SELECT, source: true, manuallyEditedFields: true } as const
type Loads = { tss: number | null; tssEstimate: number | null; hrLoad: number | null }
/** `after` is missing if the run was stopped before it could save that. */
type UndoLine = { id: string; before: Loads; after?: Loads }
type UndoHeader = { type: 'impossible-loads'; isProd: boolean; userId: string }

/** The error only, because database messages can contain values. */
function describeError(error: unknown): string {
  const { name, code } = (error ?? {}) as { name?: string; code?: string }
  return [name, code].filter(Boolean).join(' ') || 'unknown error'
}

const isSameLoads = (a: Loads, b: Loads) =>
  a.tss === b.tss && a.tssEstimate === b.tssEstimate && a.hrLoad === b.hrLoad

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
    select: {
      id: true,
      date: true,
      type: true,
      durationSec: true,
      ...EDIT_SELECT
    },
    orderBy: { date: 'asc' }
  })
  return workouts.filter((w) => isImplausiblePowerTSS(w.tss!, w.durationSec) && !hasEditedTss(w))
}

/**
 * Fitness and fatigue of the whole account. A shorter range would build on values that an
 * interrupted run left out of date.
 */
async function recalculateFitness(userId: string): Promise<boolean> {
  try {
    await withoutConsoleLog(() => recalculateStressAfterDate(userId, new Date(0)))
    return true
  } catch (error) {
    console.error(chalk.red(`  fitness and fatigue not recalculated (${describeError(error)})`))
    return false
  }
}

export async function recalculateImpossibleLoads(
  prisma: PrismaClient,
  userId: string,
  workouts: Awaited<ReturnType<typeof findImpossibleLoads>>,
  { undoPath, isProd }: { undoPath: string; isProd: boolean }
) {
  const result = { changed: 0, stillImpossible: 0, skipped: 0, failed: 0, fitnessFailed: false }
  const header: UndoHeader = { type: 'impossible-loads', isProd, userId }
  mkdirSync(dirname(undoPath), { recursive: true })
  // Never over the file of an earlier run
  writeFileSync(undoPath, `${JSON.stringify(header)}\n`, { flag: 'wx', mode: 0o600 })
  const save = (line: UndoLine) =>
    appendFileSync(undoPath, `${JSON.stringify(line)}\n`, { flush: true })

  try {
    for (const { id, durationSec, tss, tssEstimate, hrLoad } of workouts) {
      const before = { tss, tssEstimate, hrLoad }
      // A sync or the athlete may have changed it since the list was read
      const current = await prisma.workout.findFirst({
        where: { id, userId, isDuplicate: false, source: { not: 'intervals' } },
        select: EDIT_SELECT
      })
      if (!current || !isSameLoads(current, before) || hasEditedTss(current)) {
        result.skipped++
        console.log(chalk.yellow(`  skipped, changed meanwhile: ${id}`))
        continue
      }
      save({ id, before })
      try {
        await withoutConsoleLog(() => normalizeTSS(id, userId, true))
      } catch (error) {
        result.failed++
        console.error(chalk.red(`  failed (${describeError(error)}): ${id}`))
      }
      const after = await prisma.workout.findUniqueOrThrow({ where: { id }, select: LOAD_SELECT })
      save({ id, before, after })
      if (after.tss !== null && isImplausiblePowerTSS(after.tss, durationSec)) {
        result.stillImpossible++
      }
      if (after.tss !== tss) result.changed++
      console.log(`  ${id}: ${tss} -> ${after.tss}`)
    }
  } finally {
    result.fitnessFailed = !(await recalculateFitness(userId))
  }
  return result
}

export function readUndoFile(path: string): { header: UndoHeader; lines: UndoLine[] } {
  const texts = readFileSync(path, 'utf8').split('\n')
  // A workout changes only after its line is complete
  if (texts.pop()) console.log('The last line is incomplete and is left out.')
  const [header, ...rest] = texts.map((text) => JSON.parse(text)) as [UndoHeader, ...UndoLine[]]
  if (header?.type !== 'impossible-loads') {
    throw new Error('This is not an undo file of this command.')
  }
  return { header, lines: [...new Map(rest.map((line) => [line.id, line])).values()] }
}

/**
 * Puts the old loads back, except where something else changed them since. Whether that is so can't
 * be told for a workout without `after`, so it needs `includeUnfinished`.
 */
export async function restoreLoads(
  prisma: PrismaClient,
  userId: string,
  lines: UndoLine[],
  { apply, includeUnfinished = false }: { apply: boolean; includeUnfinished?: boolean }
) {
  const result = { restored: 0, already: 0, unfinished: 0, changedSince: 0, fitnessFailed: false }
  for (const { id, before, after } of lines) {
    const current = await prisma.workout.findFirst({ where: { id, userId }, select: EDIT_SELECT })
    if (current && isSameLoads(current, before)) {
      result.already++
      continue
    }
    if (current && !after && !includeUnfinished && !hasEditedTss(current)) {
      result.unfinished++
      console.log(chalk.yellow(`  the run stopped at this one: ${id}, ${before.tss} before it`))
      continue
    }
    if (!current || hasEditedTss(current) || (after && !isSameLoads(current, after))) {
      result.changedSince++
      console.log(chalk.yellow(`  left alone, changed since: ${id}`))
      continue
    }
    if (apply) {
      const { tss, tssEstimate, hrLoad } = current
      const { count } = await prisma.workout.updateMany({
        where: { id, userId, tss, tssEstimate, hrLoad },
        data: before
      })
      if (count === 0) {
        result.changedSince++
        continue
      }
    }
    result.restored++
  }
  if (apply) result.fitnessFailed = !(await recalculateFitness(userId))
  return result
}

const impossibleLoadsCommand = new Command('impossible-loads')

impossibleLoadsCommand
  .description('Recalculate stored training loads of one account that nobody can reach')
  .requiredOption('--user <email_or_id>', 'The account')
  .option('--prod', 'Use production database')
  .option('--min-load <number>', 'Only workouts with at least this load', '100')
  .option('--expect <number>', 'With --apply: how many workouts the dry run listed')
  .option('--undo-file <path>', 'Where --apply saves the old values')
  .option('--restore <path>', 'Undo a run from its undo file (only counts without --apply)')
  .option('--include-unfinished', 'With --restore: also the workout at which the run stopped')
  .option('--apply', 'Write the changes (without it, only list them)')
  .addHelpText(
    'after',
    `
Such loads come from a threshold power that is far too low. Correct that in the athlete's profile
first: the new load uses it, and heart rate where power still gives an impossible one. Use the code
of the running release, or a sync can calculate the old values again.

Loads from Intervals.icu and those entered by the athlete never change. Fitness and fatigue are
recalculated for the whole account. --apply needs --expect and stops if the number of workouts is
another one. It saves the old values to a file in backups/, or to --undo-file.

If a run is interrupted, fitness and fatigue are out of date. Run it again with the number that a
new dry run shows, also if that is 0: this recalculates them. Each run has its own undo file; to
undo several, restore the last one first. An interrupted restore can be repeated.
`
  )
  .action(async (options) => {
    const isProd = Boolean(options.prod)
    const apply = Boolean(options.apply)
    const minLoad = Number(options.minLoad)
    const connectionString = isProd ? process.env.DATABASE_URL_PROD : process.env.DATABASE_URL
    if (!connectionString) {
      console.error(
        chalk.red(isProd ? 'DATABASE_URL_PROD is not defined.' : 'DATABASE_URL is not defined.')
      )
      process.exit(1)
    }
    if (!(minLoad > 0)) {
      console.error(chalk.red('--min-load must be a number above 0.'))
      process.exit(1)
    }
    if (apply && !options.restore && options.expect === undefined) {
      console.error(chalk.red('--apply needs --expect with the number from the dry run.'))
      process.exit(1)
    }
    console.log(isProd ? chalk.yellow('Using PRODUCTION database.') : 'Using DEVELOPMENT database.')
    console.log(apply ? 'Applying changes.' : 'Dry run, nothing is written. Use --apply to write.')

    // The services use the shared client, so point it at the chosen database.
    process.env.DATABASE_URL = connectionString
    const pool = new pg.Pool({ connectionString })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    globalThis.prismaGlobalV2 = prisma

    try {
      const user = await prisma.user.findFirst({
        where: { OR: [{ id: options.user }, { email: options.user }] },
        select: { id: true, ftp: true }
      })
      if (!user) throw new Error('Account not found.')

      if (options.restore) {
        const { header, lines } = readUndoFile(options.restore)
        if (header.isProd !== isProd || header.userId !== user.id) {
          throw new Error('That run was on another database or account.')
        }
        const result = await restoreLoads(prisma, user.id, lines, {
          apply,
          includeUnfinished: Boolean(options.includeUnfinished)
        })
        console.log(
          `${apply ? 'Restored' : 'To restore'}: ${result.restored}, already as before: ${result.already}, left alone: ${result.changedSince}, unfinished (--include-unfinished): ${result.unfinished}`
        )
        if (result.fitnessFailed) process.exitCode = 1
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
      const undoPath =
        options.undoFile ??
        join('backups', `impossible-loads-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`)
      console.log(`Undo file, keep it: ${undoPath}`)
      const result = await recalculateImpossibleLoads(prisma, user.id, workouts, {
        undoPath,
        isProd
      })
      console.log(
        chalk.green(
          `Done. Changed: ${result.changed} of ${workouts.length}, skipped: ${result.skipped}, still impossible: ${result.stillImpossible}, failed: ${result.failed}`
        )
      )
      if (result.failed || result.stillImpossible || result.skipped || result.fitnessFailed) {
        process.exitCode = 1
      }
    } catch (error) {
      const isOwn = error instanceof Error && error.constructor === Error
      console.error(chalk.red(`Stopped (${isOwn ? error.message : describeError(error)})`))
      if (apply && !isOwn) {
        console.error('Fitness can be out of date now. See --help on interrupted runs.')
      }
      process.exitCode = 1
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

export default impossibleLoadsCommand
