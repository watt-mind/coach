import { Command } from 'commander'
import chalk from 'chalk'
import 'dotenv/config'
import { Prisma, PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import pg from 'pg'
import { normalizeTSS } from '../../server/utils/normalize-tss'
import { recalculateStressAfterDate } from '../../server/utils/calculate-workout-stress'

/** Providers whose imports didn't calculate a training load before CW-1212. */
const SOURCES = ['garmin', 'polar']

/** The error only, because database messages can contain values. */
function describeError(error: unknown): string {
  const { name, code } = (error ?? {}) as { name?: string; code?: string }
  return [name, code].filter(Boolean).join(' ') || 'unknown error'
}

export async function fillMissingLoads(prisma: PrismaClient, userId: string, apply: boolean) {
  const workouts = await prisma.workout.findMany({
    where: {
      userId,
      source: { in: SOURCES },
      durationSec: { gt: 0 },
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
  const result = { found: workouts.length, filled: 0, failed: 0 }
  if (!apply) return result

  let earliest: Date | null = null
  for (const { id, date } of workouts) {
    try {
      const { tss } = await normalizeTSS(id, userId)
      if (!tss) continue
      result.filled++
      earliest ??= date
    } catch (error) {
      result.failed++
      console.error(chalk.red(`  failed (${describeError(error)}): ${id}`))
    }
  }
  if (earliest) await recalculateStressAfterDate(userId, earliest)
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
Run it on production only after the release that contains CW-1178 and CW-1212, or triathlons from
Garmin count twice until the athlete's next sync.

Fitness, fatigue and form of the affected accounts rise, from their first such workout on. A load
that is already there never changes. Running it again is safe. The output has ids and counts only.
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
      for (const { id } of users) {
        try {
          const result = await fillMissingLoads(prisma, id, apply)
          if (result.found === 0) continue
          totals.accounts++
          totals.found += result.found
          totals.filled += result.filled
          totals.failed += result.failed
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
      if (totals.failed > 0) process.exitCode = 1
    } catch (error) {
      console.error(chalk.red(`Stopped (${describeError(error)})`))
      process.exitCode = 1
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

export default missingLoadsCommand
