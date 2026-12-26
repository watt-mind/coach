import { pagesById } from '../pages'
import { Command } from 'commander'
import chalk from 'chalk'
import 'dotenv/config'
import { Prisma } from '@prisma/client'
import { openCliDatabase } from '../database'
import { readIntervalsLoad } from '../../server/utils/intervals-loads'
import { keepManualEdits } from '../../server/utils/workout-edits'

const backfillMetricsCommand = new Command('metrics')
  .description('Backfill advanced metrics (strain, work, etc.) from raw JSON')
  .option('-p, --provider <provider>', 'Filter by provider (e.g., intervals, strava)', 'intervals')
  .option('-d, --dry-run', 'Dry run mode (do not commit changes)', false)
  .option('--prod', 'Use production database', false)
  .action(async (options) => {
    console.log(chalk.blue('=== Backfill Advanced Metrics ==='))
    console.log(`Provider: ${options.provider}`)
    console.log(`Dry Run: ${options.dryRun ? 'YES' : 'NO'}`)

    const { prisma, close } = openCliDatabase(options.prod)

    try {
      const pages = pagesById(({ after, take, orderBy }) =>
        prisma.workout.findMany({
          orderBy,
          take,
          where: {
            id: after ? { gt: after } : undefined,
            source: options.provider,
            rawJson: { not: Prisma.AnyNull }
          },
          select: {
            id: true,
            title: true,
            source: true,
            rawJson: true,
            // Select current values to compare
            strainScore: true,
            hrLoad: true,
            workAboveFtp: true,
            wBalDepletion: true,
            wPrime: true,
            carbsUsed: true,
            tss: true, // Added for comparison
            manuallyEditedFields: true
          }
        })
      )

      let updatedCount = 0

      for await (const workouts of pages) {
        for (const workout of workouts) {
          const raw = workout.rawJson as any
          let updates: any = {}

          if (!raw) continue

          // Intervals.icu mappings
          if (workout.source === 'intervals') {
            // Strain
            if (raw.strain_score !== undefined && raw.strain_score !== null) {
              updates.strainScore = raw.strain_score
            }

            // TSS Mapping for Intervals
            // Intervals 'Load' (icu_training_load) is their calculated TSS
            // We prioritize icu_training_load as it's the main 'Load' field in Intervals
            const tss = readIntervalsLoad(raw, 'icu_training_load') ?? readIntervalsLoad(raw, 'tss')
            if (tss !== null) updates.tss = tss

            if (raw.hr_load != null) updates.hrLoad = raw.hr_load
            const integers = {
              workAboveFtp: raw.icu_joules_above_ftp,
              wBalDepletion: raw.icu_max_wbal_depletion,
              wPrime: raw.icu_pm_w_prime ?? raw.icu_rolling_w_prime,
              carbsUsed: raw.carbs_used
            }
            for (const [field, value] of Object.entries(integers)) {
              if (typeof value === 'number' && Number.isFinite(value))
                updates[field] = Math.round(value)
            }
          }

          updates = keepManualEdits(updates, workout)

          // Check if update is needed
          let hasChanges = false
          for (const [key, value] of Object.entries(updates)) {
            // @ts-expect-error - dynamic access
            // Use loose equality for float comparison safety or undefined vs null
            if (workout[key] != value) {
              hasChanges = true
              break
            }
          }

          if (hasChanges) {
            if (options.dryRun) {
              console.log(
                chalk.yellow(`[DRY RUN] Would update ${workout.id} (${workout.title}):`),
                JSON.stringify(updates)
              )
            } else {
              await prisma.workout.update({
                where: { id: workout.id },
                data: updates
              })
              // console.log(chalk.green(`Updated ${workout.id}`));
              process.stdout.write('.')
            }
            updatedCount++
          }
        }
      }
      console.log(chalk.bold(`\nComplete. Updated ${updatedCount} workouts.`))
    } catch (error) {
      console.error(chalk.red('Error during backfill:'), error)
      process.exitCode = 1
    } finally {
      await close()
    }
  })

export default backfillMetricsCommand
