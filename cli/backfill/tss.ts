import { Command } from 'commander'
import chalk from 'chalk'
import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import pg from 'pg'
import {
  previewStressRecalculation,
  recalculateStressAfterDate
} from '../../server/utils/calculate-workout-stress'

const backfillTssCommand = new Command('tss')
  .description('Backfill Training Stress metrics (CTL, ATL) for workouts')
  .option('-u, --user <userId>', 'Target specific user ID')
  .option('-d, --dry-run', 'Dry run mode (do not commit changes)', false)
  .option('--prod', 'Use production database', false)
  .action(async (options) => {
    console.log(chalk.blue('=== Backfill Training Stress (CTL/ATL) ==='))
    console.log(`Dry Run: ${options.dryRun ? 'YES' : 'NO'}`)
    if (options.user) console.log(`Target User: ${options.user}`)

    // Database selection logic
    const isProd = options.prod
    const connectionString = isProd ? process.env.DATABASE_URL_PROD : process.env.DATABASE_URL

    if (isProd) {
      if (!connectionString) {
        console.error(chalk.red('DATABASE_URL_PROD is not defined.'))
        process.exit(1)
      }
      console.log(chalk.yellow('Using PRODUCTION database.'))
    } else {
      console.log(chalk.blue('Using DEVELOPMENT database.'))
    }

    // Initialize Prisma Client dynamically
    const pool = new pg.Pool({ connectionString })
    const adapter = new PrismaPg(pool)
    const prisma = new PrismaClient({ adapter })
    // The shared recalculation must use the database chosen above.
    ;(globalThis as any).prismaGlobalV2 = prisma

    try {
      // Get users to process
      const users = options.user
        ? await prisma.user.findMany({
            where: { id: options.user },
            select: { id: true, email: true }
          })
        : await prisma.user.findMany({
            where: {
              workouts: {
                some: {
                  isDuplicate: false
                  // durationSec: { gt: 0 } // Optional filter from original script, keeping it broad here
                }
              }
            },
            select: { id: true, email: true }
          })

      if (users.length === 0) {
        console.log(chalk.yellow('No users found to process.'))
        return
      }

      console.log(`Found ${users.length} user(s) to process.\n`)

      let totalUpdated = 0
      let totalSkipped = 0

      for (const user of users) {
        console.log(chalk.cyan(`Processing User: ${user.email || user.id}`))

        // The app's own recalculation, which advances the loads once per calendar day.
        const from = new Date(0)
        const preview = await previewStressRecalculation(user.id, from)
        const { ctl, atl, changedCount, workoutCount } = preview
        if (!options.dryRun) await recalculateStressAfterDate(user.id, from)

        const skipped = workoutCount - changedCount
        if (options.dryRun) {
          console.log(
            chalk.yellow(`  [DRY RUN] Would update ${changedCount} workouts, skip ${skipped}.`)
          )
        } else {
          console.log(chalk.green(`  Updated ${changedCount} workouts, skipped ${skipped}.`))
        }
        console.log(`  Final Status: CTL ${ctl.toFixed(1)}, ATL ${atl.toFixed(1)}, TSB ${(ctl - atl).toFixed(1)}
`)

        totalUpdated += changedCount
        totalSkipped += skipped
      }

      console.log(chalk.bold('=== Summary ==='))
      console.log(`Users Processed: ${users.length}`)
      if (options.dryRun) {
        console.log(`Total Workouts That Would Be Updated: ${totalUpdated}`)
      } else {
        console.log(`Total Workouts Updated: ${totalUpdated}`)
      }
      console.log(`Total Workouts Skipped: ${totalSkipped}`)
    } catch (error) {
      console.error(chalk.red('Error during backfill:'), error)
      process.exit(1)
    } finally {
      await prisma.$disconnect()
    }
  })

export default backfillTssCommand
