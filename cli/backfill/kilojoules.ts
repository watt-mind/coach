import { openCliDatabase } from '../database'
import { Command } from 'commander'
import chalk from 'chalk'
import 'dotenv/config'

const command = new Command('kilojoules')
  .description('Fix Kilojoules stored as Joules (divide by 1000)')
  .option('-d, --dry-run', 'Dry run (do not update database)', false)
  .option('--prod', 'Use production database', false)
  .action(async (options) => {
    console.log(chalk.blue('=== Migrate Kilojoules (Joules -> kJ) ==='))
    console.log(`Dry Run: ${options.dryRun ? 'YES' : 'NO'}`)

    const { prisma, close } = openCliDatabase(options.prod)

    try {
      const threshold = 20000

      const workouts = await prisma.workout.findMany({
        where: {
          kilojoules: {
            gt: threshold
          }
        },
        select: {
          id: true,
          averageWatts: true,
          kilojoules: true,
          durationSec: true
        }
      })

      console.log(chalk.yellow(`Found ${workouts.length} workouts with kilojoules > ${threshold}`))

      if (workouts.length === 0) {
        console.log(chalk.green('No workouts need migration.'))
        return
      }

      let updatedCount = 0
      for (const w of workouts) {
        const joules = (w.averageWatts ?? 0) * w.durationSec
        // Allow for rounding and small differences between moving and recorded time.
        if (!w.kilojoules || joules <= 0 || Math.abs(w.kilojoules - joules) > joules * 0.1) {
          console.log(
            `Skipped ${w.id}: ${w.kilojoules} not confirmed as joules (expected ${joules || 'unknown'})`
          )
          continue
        }
        const newKj = Math.round(w.kilojoules / 1000)
        if (options.dryRun) {
          console.log(`[Dry Run] Would update ${w.id}: ${w.kilojoules} -> ${newKj}`)
          continue
        }
        await prisma.workout.update({
          where: { id: w.id, kilojoules: w.kilojoules },
          data: { kilojoules: newKj }
        })
        updatedCount++
        if (updatedCount % 100 === 0) {
          process.stdout.write('.')
        }
      }

      console.log('\n' + chalk.green(`Successfully updated ${updatedCount} workouts.`))
    } catch (error) {
      console.error(chalk.red('Error during migration:'), error)
      process.exitCode = 1
    } finally {
      await close()
    }
  })

export default command
