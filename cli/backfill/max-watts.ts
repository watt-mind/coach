import { Command } from 'commander'
import chalk from 'chalk'
import { PrismaClient, Prisma } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import pg from 'pg'

const backfillMaxWattsCommand = new Command('max-watts')

backfillMaxWattsCommand
  .description('Backfill maxWatts field from rawJson and averageWatts')
  .option('--prod', 'Use production database')
  .option('--dry-run', 'Run without saving changes', false)
  .option('--user <email>', 'Filter by user email')
  .option('--limit <number>', 'Limit the number of records to process', '2000')
  .action(async (options) => {
    const isProd = options.prod
    const isDryRun = options.dryRun
    const limit = parseInt(options.limit)

    const connectionString = isProd ? process.env.DATABASE_URL_PROD : process.env.DATABASE_URL

    if (isProd) {
      if (!connectionString) {
        console.error(chalk.red('DATABASE_URL_PROD is not defined.'))
        process.exit(1)
      }
      console.log(chalk.yellow('⚠️  Using PRODUCTION database.'))
    } else {
      console.log(chalk.blue('Using DEVELOPMENT database.'))
    }

    if (isDryRun) {
      console.log(chalk.cyan('🔍 DRY RUN mode enabled. No changes will be saved.'))
    }

    const pool = new pg.Pool({ connectionString })
    const adapter = new PrismaPg(pool)
    const prisma = new PrismaClient({ adapter })

    try {
      if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error('Invalid --limit')
      const userFilter = options.user
        ? Prisma.sql`AND "userId" IN (SELECT id FROM "User" WHERE email = ${options.user})`
        : Prisma.empty
      const candidates = Prisma.sql`
        WITH powers AS (
          SELECT id,
            COALESCE(
              NULLIF(("rawJson"->>'max_watts')::float, 0),
              NULLIF(("rawJson"->>'icu_pm_p_max')::float, 0),
              NULLIF(("rawJson"->>'icu_rolling_p_max')::float, 0),
              NULLIF(("rawJson"->>'p_max')::float, 0),
              "averageWatts"
            ) AS watts
          FROM "Workout"
          WHERE ("maxWatts" IS NULL OR "maxWatts" = 0)
            AND ('maxWatts' = ANY("manuallyEditedFields")) IS NOT TRUE
            ${userFilter}
        )
        SELECT id, round(watts) AS watts FROM powers
        WHERE round(watts) BETWEEN 1 AND 2147483647
        ORDER BY id LIMIT ${limit}
      `
      if (isDryRun) {
        const [row] = await prisma.$queryRaw<
          { count: bigint }[]
        >`SELECT COUNT(*) AS count FROM (${candidates}) AS candidates`
        console.log(chalk.green(`[DRY RUN] Would update ${row!.count} records.`))
        return
      }
      const result = await prisma.$executeRaw`
        UPDATE "Workout" w SET "maxWatts" = candidates.watts
        FROM (${candidates}) AS candidates
        WHERE w.id = candidates.id AND (w."maxWatts" IS NULL OR w."maxWatts" = 0)
          AND ('maxWatts' = ANY(w."manuallyEditedFields")) IS NOT TRUE
      `

      console.log('\n' + chalk.bold('Summary:'))
      console.log(`Updated: ${chalk.green(result)} records.`)
    } catch (e: any) {
      console.error(chalk.red('Error:'), e)
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

export default backfillMaxWattsCommand
