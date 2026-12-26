import { Command } from 'commander'
import chalk from 'chalk'
import type { PersonalBest, PrismaClient } from '@prisma/client'
import { pbDetectionService } from '../../server/utils/services/pbDetectionService'
import { isMisfiledRecord, parseSportRecordType } from '../../shared/personal-best-types'
import {
  addRepairOptions,
  describeError,
  readRepairUndoFile,
  RepairUndoFile,
  runRepair,
  UndoWriteError
} from './repair-undo'

/** `after` is missing if the run was stopped before it could save that. */
export type RecordsStep = { userId: string; before: PersonalBest[]; after?: PersonalBest[] }

/** All records that are kept per sport. A move changes no other ones. */
async function readRecords(
  prisma: Pick<PrismaClient, 'personalBest'>,
  userId: string
): Promise<PersonalBest[]> {
  const records = await prisma.personalBest.findMany({
    where: { userId },
    orderBy: { type: 'asc' }
  })
  return records.filter((record) => parseSportRecordType(record.type))
}

/** Compares records from the file, where dates are texts, with ones from the database. */
const isSameRecords = (a: PersonalBest[], b: PersonalBest[]) => {
  const values = (records: PersonalBest[]) =>
    JSON.stringify(
      records.map((r) => [r.id, r.type, r.category, r.value, r.workoutId, new Date(r.date)])
    )
  return values(a) === values(b)
}

/** Returns false when the cycling records could not be worked out. */
export async function moveRecords(
  prisma: PrismaClient,
  userId: string,
  types: string[],
  undo: RepairUndoFile<RecordsStep>
): Promise<boolean> {
  const before = await readRecords(prisma, userId)
  undo.save({ userId, before })
  try {
    return await pbDetectionService.moveMisfiledRecords(userId, types)
  } finally {
    undo.save({ userId, before, after: await readRecords(prisma, userId) })
  }
}

export type RestoreOutcome = 'restored' | 'already' | 'unfinished' | 'changed'

/** Puts the records of an account back together, unless one of them changed since the run. */
export async function restoreRecords(
  prisma: PrismaClient,
  { userId, before, after }: RecordsStep,
  { apply, includeUnfinished = false }: { apply: boolean; includeUnfinished?: boolean }
): Promise<RestoreOutcome> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`personal-bests:${userId}`}))`
    const current = await readRecords(tx, userId)
    if (isSameRecords(current, before)) return 'already'
    if (!after && !includeUnfinished) return 'unfinished'
    if (after && !isSameRecords(current, after)) return 'changed'
    if (!apply) return 'restored'
    await tx.personalBest.deleteMany({ where: { id: { in: current.map(({ id }) => id) } } })
    const workouts = await tx.workout.findMany({
      where: { id: { in: before.flatMap((record) => record.workoutId ?? []) } },
      select: { id: true }
    })
    const ids = new Set(workouts.map(({ id }) => id))
    await tx.personalBest.createMany({
      data: before.map((record) => ({
        ...record,
        // As when a workout is deleted
        workoutId: record.workoutId && ids.has(record.workoutId) ? record.workoutId : null,
        metadata: record.metadata ?? undefined
      }))
    })
    return 'restored'
  })
}

const sportRecordsCommand = new Command('sport-records')

addRepairOptions(sportRecordsCommand)
  .description('Separate power and climbing records of other sports from the cycling records')
  .option('--user <email_or_id>', 'Only this account')
  .addHelpText(
    'after',
    `
Run it on production only after the release that contains CW-1274. The older version would store
records of other sports as cycling records again.

It moves each such record to the type of its own sport and works out the best ride for the cycling
type from all workouts of the account. Other types stay as they are, and the metric history gets no
entries. The output has ids and types only.

Without it, an account is updated when its next workout with power or climbing arrives. Until then
the app shows the records under their own sport, and no cycling record of that type.

If an account fails, its records are worked out again when the athlete next opens the performance
page. An interrupted run can be repeated.

Restoring leaves an account alone if a power or climbing record of it changed since. A new record
that a sync stored during the few seconds of its move counts as part of the run. A restored
account is moved again when its next workout with power or climbing arrives.
`
  )
  .action((options) =>
    runRepair(options, async (prisma, isProd, apply) => {
      const onlyUser = options.user && { OR: [{ id: options.user }, { email: options.user }] }
      if (options.restore) {
        const only =
          onlyUser &&
          (await prisma.user.findFirstOrThrow({ where: onlyUser, select: { id: true } }))
        const steps = readRepairUndoFile<RecordsStep>(
          options.restore,
          'sport-records',
          isProd,
          (step) => step.userId
        ).filter((step) => !only || step.userId === only.id)
        const counts = { restored: 0, already: 0, unfinished: 0, changed: 0, failed: 0 }
        for (const step of steps) {
          try {
            const outcome = await restoreRecords(prisma, step, {
              apply,
              includeUnfinished: Boolean(options.includeUnfinished)
            })
            counts[outcome]++
          } catch (error) {
            counts.failed++
            console.error(chalk.red(`Account ${step.userId} failed (${describeError(error)})`))
          }
        }
        console.log(
          `Accounts ${apply ? 'restored' : 'to restore'}: ${counts.restored}, already as before: ${counts.already}, changed since: ${counts.changed}, unfinished (--include-unfinished): ${counts.unfinished}, failed: ${counts.failed}`
        )
        if (counts.failed > 0) process.exitCode = 1
        return
      }

      const records = await prisma.personalBest.findMany({
        where: {
          OR: [{ type: { startsWith: 'POWER_' } }, { type: 'ELEVATION_GAIN' }],
          category: { not: 'CYCLE' },
          ...(onlyUser && { user: onlyUser })
        },
        select: { userId: true, type: true, category: true },
        orderBy: [{ userId: 'asc' }, { type: 'asc' }]
      })
      const typesByUser = new Map<string, string[]>()
      const misfiled = records.filter(isMisfiledRecord)
      for (const record of misfiled) {
        typesByUser.set(record.userId, [...(typesByUser.get(record.userId) ?? []), record.type])
      }

      const undo = apply
        ? new RepairUndoFile<RecordsStep>('sport-records', isProd, options.undoFile)
        : undefined
      if (undo) console.log(`Undo file, keep it: ${undo.path}`)

      let failed = 0
      for (const [userId, types] of typesByUser) {
        console.log(`Account ${userId}: ${types.join(', ')}`)
        if (!undo) continue
        try {
          if (await moveRecords(prisma, userId, types, undo)) continue
          console.error(chalk.red('  cycling records not worked out'))
        } catch (error) {
          if (error instanceof UndoWriteError) throw error
          console.error(chalk.red(`  failed (${describeError(error)})`))
        }
        failed++
      }
      console.log(chalk.green(`\n${apply ? 'Done.' : 'Dry run complete.'}`))
      console.log(`Accounts: ${typesByUser.size}, records: ${misfiled.length}, failed: ${failed}`)
      if (failed > 0) process.exitCode = 1
    })
  )

export default sportRecordsCommand
