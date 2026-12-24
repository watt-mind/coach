import { Command } from 'commander'
import chalk from 'chalk'
import 'dotenv/config'
import { Prisma, PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import pg from 'pg'
import { normalizeTSS } from '../../server/utils/normalize-tss'
import { withoutConsoleLog } from './hidden-duplicates'
import { recalculateStressAfterDate } from '../../server/utils/calculate-workout-stress'

/** Providers whose imports didn't calculate a training load before CW-1212. */
const SOURCES = ['garmin', 'polar']

/** The error only, because database messages can contain values. */
function describeError(error: unknown): string {
  const { name, code } = (error ?? {}) as { name?: string; code?: string }
  return [name, code].filter(Boolean).join(' ') || 'unknown error'
}

export async function fillMissingLoads(prisma: PrismaClient, userId: string, apply: boolean) {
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

  const workouts = await prisma.workout.findMany({
    where: {
      userId,
      source: { in: SOURCES },
      durationSec: { gt: 0 },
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
    select: { id: true, date: true },
    orderBy: { date: 'asc' }
  })
  const result = { found: workouts.length, filled: 0, failed: 0, loadsFailed: false }
  if (!apply) return result

  let earliest: Date | null = null
  for (const { id, date } of workouts) {
    try {
      const { tss } = await withoutConsoleLog(() => normalizeTSS(id, userId))
      if (!tss) continue
      result.filled++
      earliest ??= date
    } catch (error) {
      result.failed++
      console.error(chalk.red(`  failed (${describeError(error)}): ${id}`))
    }
  }
  if (earliest) {
    const from = earliest
    try {
      await withoutConsoleLog(() => recalculateStressAfterDate(userId, from))
    } catch (error) {
      result.loadsFailed = true
      console.error(chalk.red(`  fitness and fatigue not recalculated (${describeError(error)})`))
    }
  }
  return result
}

const missingLoadsCommand = new Command('missing-loads')

missingLoadsCommand
  .description('Calculate the training load of Garmin and Polar workouts that have none')
  .option('--prod', 'Use production database')
  .option('--user <email_or_id>', 'Only this account')
  .option('--apply', 'Write the changes (without it, only count them)')
  .addHelpText(
    'after',
    `
Run it on production only after the release that contains CW-1178 and CW-1212, or new workouts keep
arriving without a load. The whole of a triathlon from Garmin is left out if its parts are stored.

Fitness and fatigue of the affected accounts rise, from their first such workout on, and form
changes with them. A load that is already there never changes. The output has ids and counts only.

If a run is interrupted, the last account may keep old fitness and fatigue values, and another run
does not find it again. This recalculates them for all accounts:
pnpm exec tsx scripts/recalculate-all-stress.ts [--prod]
`
  )
  .action(async (options) => {
    const isProd = Boolean(options.prod)
    const apply = Boolean(options.apply)
    const connectionString = isProd ? process.env.DATABASE_URL_PROD : process.env.DATABASE_URL
    if (!connectionString) {
      console.error(
        chalk.red(isProd ? 'DATABASE_URL_PROD is not defined.' : 'DATABASE_URL is not defined.')
      )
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
      const users = await prisma.user.findMany({
        where: {
          workouts: { some: { source: { in: SOURCES }, isDuplicate: false } },
          ...(options.user && {
            OR: [{ id: options.user }, { email: options.user }]
          })
        },
        select: { id: true },
        orderBy: { id: 'asc' }
      })

      const totals = { accounts: 0, found: 0, filled: 0, failed: 0 }
      const staleLoads: string[] = []
      for (const { id } of users) {
        try {
          const result = await fillMissingLoads(prisma, id, apply)
          if (result.found === 0) continue
          totals.accounts++
          totals.found += result.found
          totals.filled += result.filled
          totals.failed += result.failed
          if (result.loadsFailed) staleLoads.push(id)
          console.log(`Account ${id}: ${result.found} without a load, ${result.filled} filled`)
        } catch (error) {
          totals.failed++
          console.error(chalk.red(`Account ${id} failed (${describeError(error)})`))
        }
      }
      console.log(chalk.green(`\n${apply ? 'Done.' : 'Dry run complete.'}`))
      console.log(
        `Accounts: ${totals.accounts}, workouts without a load: ${totals.found}, filled: ${totals.filled}, failed: ${totals.failed}`
      )
      if (staleLoads.length > 0) {
        console.error(chalk.red(`Fitness still to recalculate: ${staleLoads.join(', ')}`))
        console.error(
          `  pnpm exec tsx scripts/recalculate-all-stress.ts${isProd ? ' --prod' : ''}   # all accounts`
        )
      }
      if (totals.failed > 0 || staleLoads.length > 0) process.exitCode = 1
    } catch (error) {
      console.error(chalk.red(`Stopped (${describeError(error)})`))
      process.exitCode = 1
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

export default missingLoadsCommand
