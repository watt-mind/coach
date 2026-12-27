import { workoutStreamRepository } from '../../server/utils/repositories/workoutStreamRepository'
import { openCliDatabase } from '../database'
import { Command } from 'commander'
import chalk from 'chalk'
import 'dotenv/config'
import { pbDetectionService } from '../../server/utils/services/pbDetectionService'
import { parseWorkoutRef } from './workout-ref'

const pbCheckCommand = new Command('pb-check')

pbCheckCommand
  .description('Test Personal Best detection logic against a specific workout')
  .argument('[url]', 'Optional URL of the workout or workout ID')
  .option('--prod', 'Use production database')
  .option('--id <workoutId>', 'Filter by workout ID')
  .option('--apply', 'Save detected personal bests (default previews candidates)')
  .action(async (url, options) => {
    let workoutId = options.id
    let isProd = options.prod

    if (url) {
      const ref = parseWorkoutRef(url)
      workoutId ||= ref.workoutId

      if (ref.isProd) {
        isProd = true
        console.log(chalk.yellow('Detected coachwatts.com context. Forcing --prod mode.'))
      }
    }

    if (!workoutId) {
      console.error(chalk.red('Error: Workout ID is required.'))
      process.exit(1)
    }

    const { prisma, close } = openCliDatabase(isProd)

    try {
      console.log(chalk.gray(`Fetching workout ${workoutId}...`))

      const workout = await prisma.workout.findUnique({
        where: { id: workoutId },
        include: { user: true }
      })

      if (!workout) {
        console.error(chalk.red(`Workout not found: ${workoutId}`))
        process.exitCode = 1
        return
      }

      console.log('')
      console.log(
        chalk.cyan(`=== Workout Information ===
Title:    ${workout.title}
Type:     ${workout.type}
Date:     ${workout.date.toISOString().split('T')[0]}
User:     ${workout.user?.name} (${workout.user?.email})
`)
      )

      console.log(chalk.gray('Running PB detection logic...'))

      const streams = await workoutStreamRepository.findByWorkoutId(workoutId)
      if (!streams) {
        console.log('No streams found.')
        return
      }
      const input = { ...workout, streams }
      const results = options.apply
        ? await pbDetectionService.detectPBs(input, prisma)
        : pbDetectionService.collectCandidates(input)

      if (!results || results.length === 0) {
        console.log(chalk.yellow('No personal bests to report.'))
        return
      }

      console.log('')
      console.log(
        chalk.bold.green(
          options.apply
            ? 'Personal bests saved'
            : 'Dry run: candidate efforts only. Use --apply to save records.'
        )
      )

      results.forEach((pb) => {
        const isPace = pb.unit === 's'
        let displayValue = pb.value.toString()
        if (isPace) {
          const mins = Math.floor(pb.value / 60)
          const secs = Math.floor(pb.value % 60)
          displayValue = `${mins}:${secs.toString().padStart(2, '0')}`
        }

        console.log(
          chalk.white(
            `  • ${chalk.bold(pb.label)}: ${chalk.yellow(displayValue)}${isPace ? '' : pb.unit}`
          )
        )
      })
    } catch (e: any) {
      process.exitCode = 1
      console.error('')
      console.error(chalk.red('Error during detection:'), e)
    } finally {
      await close()
    }
  })

export default pbCheckCommand
