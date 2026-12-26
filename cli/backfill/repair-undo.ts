import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Command } from 'commander'
import chalk from 'chalk'
import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import pg from 'pg'

type Header = { type: 'repair-undo'; command: string; isProd: boolean }

/** The error only, because database messages can contain values. */
export function describeError(error: unknown): string {
  const { name, code } = (error ?? {}) as { name?: string; code?: string }
  return [name, code].filter(Boolean).join(' ') || 'unknown error'
}

/** Without a complete undo file a repair must not go on. */
export class UndoWriteError extends Error {}

/**
 * Saves the state before and after each step of a repair to a file that only this user can read,
 * one JSON line each. A step without its state after it is one at which the run was stopped.
 */
export class RepairUndoFile<Step> {
  readonly path: string
  private isBroken = false

  constructor(command: string, isProd: boolean, path?: string) {
    const time = new Date().toISOString().replace(/[:.]/g, '-')
    this.path = path ?? join('backups', `${command}-${time}.jsonl`)
    const header: Header = { type: 'repair-undo', command, isProd }
    mkdirSync(dirname(this.path), { recursive: true })
    // Never over the file of an earlier run
    writeFileSync(this.path, `${JSON.stringify(header)}\n`, { flag: 'wx', mode: 0o600 })
  }

  save(step: Step) {
    // After a failed write the file can end in half a line, and more lines would make it unreadable
    if (this.isBroken) throw new UndoWriteError('The undo file is incomplete.')
    try {
      appendFileSync(this.path, `${JSON.stringify(step)}\n`, { flush: true })
    } catch (error) {
      this.isBroken = true
      throw new UndoWriteError('The undo file could not be written.', { cause: error })
    }
  }
}

/** The steps of a run. `keyOf` tells which lines belong to one step; the last one counts. */
export function readRepairUndoFile<Step>(
  path: string,
  command: string,
  isProd: boolean,
  keyOf: (step: Step) => string
): Step[] {
  const texts = readFileSync(path, 'utf8').split('\n')
  // Nothing changes before its line is complete
  if (texts.pop()) console.log('The last line is incomplete and is left out.')
  const [header, ...steps] = texts.map((text) => JSON.parse(text)) as [Header, ...Step[]]
  if (header?.type !== 'repair-undo' || header.command !== command) {
    throw new Error('This is not an undo file of this command.')
  }
  if (header.isProd !== isProd) {
    throw new Error(`That run was ${header.isProd ? '' : 'not '}on production.`)
  }
  return [...new Map(steps.map((step) => [keyOf(step), step])).values()]
}

/** Options that every repair with an undo file has. */
export function addRepairOptions(command: Command): Command {
  return command
    .option('--prod', 'Use production database')
    .option('--undo-file <path>', 'Where --apply saves the old values, otherwise in backups/')
    .option('--restore <path>', 'Undo a run from its undo file (only counts without --apply)')
    .option('--include-unfinished', 'With --restore: also the step at which the run stopped')
    .option('--apply', 'Write the changes (without it, only list them)')
}

/** Runs a repair with the chosen database, which the services use too. */
export async function runRepair(
  options: { prod?: boolean; apply?: boolean },
  run: (prisma: PrismaClient, isProd: boolean, apply: boolean) => Promise<void>
) {
  const isProd = Boolean(options.prod)
  const apply = Boolean(options.apply)
  const name = isProd ? 'DATABASE_URL_PROD' : 'DATABASE_URL'
  const connectionString = process.env[name]
  if (!connectionString) {
    console.error(chalk.red(`${name} is not defined.`))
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
    await run(prisma, isProd, apply)
  } catch (error) {
    const isOwn =
      error instanceof UndoWriteError || (error instanceof Error && error.constructor === Error)
    console.error(chalk.red(`Stopped (${isOwn ? error.message : describeError(error)})`))
    if (apply) console.error('What was done is in the undo file. See --help on interrupted runs.')
    process.exitCode = 1
  } finally {
    await prisma.$disconnect()
    await pool.end()
  }
}
