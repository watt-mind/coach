import { Command } from 'commander'
import chalk from 'chalk'
import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import pg from 'pg'
import { pbDetectionService } from '../../server/utils/services/pbDetectionService'
import { isMisfiledRecord } from '../../shared/personal-best-types'

/** The error only, because database messages can contain values. */
function describeError(error: unknown): string {
  const { name, code } = (error ?? {}) as { name?: string; code?: string }
  return [name, code].filter(Boolean).join(' ') || 'unknown error'
}

const sportRecordsCommand = new Command('sport-records')

sportRecordsCommand
  .description('Separate power and climbing records of other sports from the cycling records')
  .option('--prod', 'Use production database')
  .option('--user <email_or_id>', 'Only this account')
  .option('--apply', 'Write the changes (without it, only list them)')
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
page.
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
      const records = await prisma.personalBest.findMany({
        where: {
          OR: [{ type: { startsWith: 'POWER_' } }, { type: 'ELEVATION_GAIN' }],
          category: { not: 'CYCLE' },
          ...(options.user && {
            user: { OR: [{ id: options.user }, { email: options.user }] }
          })
        },
        select: { userId: true, type: true, category: true },
        orderBy: [{ userId: 'asc' }, { type: 'asc' }]
      })
      const typesByUser = new Map<string, string[]>()
      for (const record of records.filter(isMisfiledRecord)) {
        typesByUser.set(record.userId, [...(typesByUser.get(record.userId) ?? []), record.type])
      }

      let failed = 0
      for (const [userId, types] of typesByUser) {
        console.log(`Account ${userId}: ${types.join(', ')}`)
        if (!apply) continue
        try {
          if (await pbDetectionService.moveMisfiledRecords(userId, types)) continue
          console.error(chalk.red('  cycling records not worked out'))
        } catch (error) {
          console.error(chalk.red(`  failed (${describeError(error)})`))
        }
        failed++
      }
      console.log(chalk.green(`\n${apply ? 'Done.' : 'Dry run complete.'}`))
      console.log(`Accounts: ${typesByUser.size}, records: ${records.length}, failed: ${failed}`)
      if (failed > 0) process.exitCode = 1
    } catch (error) {
      console.error(chalk.red(`Stopped (${describeError(error)})`))
      process.exitCode = 1
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

export default sportRecordsCommand
