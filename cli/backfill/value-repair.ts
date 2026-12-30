import chalk from 'chalk'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  addRepairOptions,
  describeError,
  readRepairUndoFile,
  RepairUndoFile,
  runRepair,
  UndoWriteError
} from './repair-undo'
import { Command } from 'commander'

const BATCH_SIZE = 200

/** `changed` is missing if the run was stopped before it could save which rows it changed. */
export type ValueStep<Row> = { key: string; userId: string; rows: Row[]; changed?: string[] }

/** A repair that sets a few columns of single rows, which need no recalculation afterwards. */
export type ValueRepair<Row extends { id: string; userId: string }> = {
  name: string
  what: string
  find: (prisma: PrismaClient, userId?: string) => Promise<Row[]>
  /** Changes the rows that still are as they were found, and returns their ids. */
  repair: (tx: Prisma.TransactionClient, rows: Row[]) => Promise<string[]>
  /** What follows from the changed rows, once they are saved. */
  afterRepair?: (rows: Row[]) => Promise<void>
  /** Gives the rows that still are as the repair left them their old values. */
  restore: (tx: Prisma.TransactionClient, rows: Row[]) => Promise<string[]>
}

function toBatches<Row extends { userId: string }>(rows: Row[]) {
  const byUser = Map.groupBy(rows, (row) => row.userId)
  return [...byUser].flatMap(([userId, own]) =>
    Array.from({ length: Math.ceil(own.length / BATCH_SIZE) }, (_, i) => ({
      key: `${userId}:${i}`,
      userId,
      rows: own.slice(i * BATCH_SIZE, (i + 1) * BATCH_SIZE)
    }))
  )
}

export async function applyValueRepair<Row extends { id: string; userId: string }>(
  prisma: PrismaClient,
  repair: ValueRepair<Row>,
  rows: Row[],
  undo: Pick<RepairUndoFile<ValueStep<Row>>, 'save'>
) {
  const sum = { changed: 0, skipped: 0, failed: 0, incomplete: [] as string[] }
  for (const step of toBatches(rows)) {
    undo.save(step)
    let isSaved = false
    try {
      const changed = await prisma.$transaction((tx) => repair.repair(tx, step.rows))
      undo.save({ ...step, changed })
      sum.changed += changed.length
      sum.skipped += step.rows.length - changed.length
      isSaved = true
      await repair.afterRepair?.(step.rows.filter((row) => changed.includes(row.id)))
    } catch (error) {
      if (error instanceof UndoWriteError) throw error
      if (isSaved) {
        sum.incomplete.push(step.userId)
        console.error(
          chalk.red(`Account ${step.userId}: saved, but not completed (${describeError(error)})`)
        )
        continue
      }
      sum.failed += step.rows.length
      console.error(chalk.red(`Account ${step.userId} failed (${describeError(error)})`))
    }
  }
  return sum
}

export async function restoreValues<Row extends { id: string; userId: string }>(
  prisma: PrismaClient,
  repair: ValueRepair<Row>,
  steps: ValueStep<Row>[],
  includeUnfinished = false
) {
  const sum = { restored: 0, changedSince: 0, unfinished: 0 }
  for (const { rows, changed } of steps) {
    if (!changed && !includeUnfinished) {
      sum.unfinished += rows.length
      continue
    }
    const own = changed ? rows.filter((row) => changed.includes(row.id)) : rows
    if (own.length === 0) continue
    const restored = await prisma.$transaction((tx) => repair.restore(tx, own))
    sum.restored += restored.length
    sum.changedSince += own.length - restored.length
  }
  return sum
}

export function createValueRepairCommand<Row extends { id: string; userId: string }>(
  repair: ValueRepair<Row>
): Command {
  return addRepairOptions(new Command(repair.name))
    .option('--user <email_or_id>', 'Only this account')
    .option('--expect <number>', 'With --apply: how many the dry run counted')
    .action(async (options) => {
      if (options.apply && !options.restore && options.expect === undefined) {
        console.error(chalk.red('--apply needs --expect with the number from the dry run.'))
        process.exit(1)
      }
      await runRepair(options, async (prisma, isProd, apply) => {
        const only = options.user
          ? await prisma.user.findFirst({
              where: { OR: [{ id: options.user }, { email: options.user }] },
              select: { id: true }
            })
          : undefined
        if (only === null) throw new Error('Account not found.')

        if (options.restore) {
          const steps = readRepairUndoFile<ValueStep<Row>>(
            options.restore,
            repair.name,
            isProd,
            (step) => step.key
          ).filter((step) => !only || step.userId === only.id)
          if (!apply) {
            const count = steps.reduce((n, step) => n + (step.changed?.length ?? 0), 0)
            const open = steps.reduce((n, step) => n + (step.changed ? 0 : step.rows.length), 0)
            console.log(`${repair.what} to restore: ${count}, unfinished: ${open}`)
            return
          }
          const sum = await restoreValues(prisma, repair, steps, Boolean(options.includeUnfinished))
          console.log(
            `Restored: ${sum.restored}, changed since: ${sum.changedSince}, unfinished (--include-unfinished): ${sum.unfinished}`
          )
          return
        }

        const rows = await repair.find(prisma, only?.id)
        const users = Map.groupBy(rows, (row) => row.userId)
        if (!apply) {
          for (const [userId, own] of users) console.log(`Account ${userId}: ${own.length}`)
          console.log(chalk.green(`${repair.what}: ${rows.length} in ${users.size} accounts`))
          return
        }
        if (String(rows.length) !== options.expect.trim()) {
          throw new Error(`Found ${rows.length}, not ${options.expect}. Nothing changed.`)
        }
        const undo = new RepairUndoFile<ValueStep<Row>>(repair.name, isProd, options.undoFile)
        console.log(`Undo file, keep it: ${undo.path}`)
        const sum = await applyValueRepair(prisma, repair, rows, undo)
        console.log(
          chalk.green(
            `Done. Changed: ${sum.changed} of ${rows.length}, changed meanwhile: ${sum.skipped}, failed: ${sum.failed}`
          )
        )
        if (sum.failed > 0 || sum.incomplete.length > 0) process.exitCode = 1
      })
    })
}
