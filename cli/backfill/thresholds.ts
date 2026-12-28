import { attachStreamsToWorkouts } from '../../server/utils/repositories/workoutStreamRepository'
import { openCliDatabase } from '../database'
import { Command } from 'commander'
import chalk from 'chalk'
import { thresholdDetectionService } from '../../server/utils/services/thresholdDetectionService'

const backfillThresholdsCommand = new Command('thresholds')

backfillThresholdsCommand
  .description('High-performance detection and backfill of FTP/LTHR increases.')
  .option('--prod', 'Use production database')
  .option('--user <email>', 'Filter to a specific user email')
  .option('--user-id <uuid>', 'Filter to a specific user ID')
  .option('--limit <number>', 'Max workouts to process', '1000')
  .option('--days <number>', 'Look back this many days', '365')
  .option('--batch-size <number>', 'Database fetch batch size', '200')
  .option('--concurrency <number>', 'Athletes processed in parallel', '5')
  .option('--dry-run', 'Run without saving changes', false)
  .action(async (options) => {
    const isProd = Boolean(options.prod)
    const limit = Number.parseInt(options.limit, 10)
    const days = Number.parseInt(options.days, 10)
    const batchSize = Number.parseInt(options.batchSize, 10)
    const concurrency = Number.parseInt(options.concurrency, 10)
    const dryRun = Boolean(options.dryRun)
    const userEmail = options.user ? String(options.user).trim().toLowerCase() : null
    const userId = options.userId ? String(options.userId).trim() : null

    if (dryRun) console.log(chalk.cyan('DRY RUN mode enabled. No changes will be saved.'))
    const { prisma, close } = openCliDatabase(isProd)

    try {
      const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000)

      const filters: any = {
        date: { gte: since },
        isDuplicate: false,
        OR: [{ streamsV2: { isNot: null } }, { streams: { isNot: null } }]
      }

      if (userEmail) filters.user = { email: userEmail }
      if (userId) filters.userId = userId

      // Count total matching workouts
      const totalMatching = await prisma.workout.count({ where: filters })
      const toProcess = Math.min(totalMatching, limit)

      console.log(
        chalk.cyan(`Target: Processing ${toProcess} of ${totalMatching} matching workouts.`)
      )
      console.log(chalk.gray(`Batch Size: ${batchSize} | Concurrency: ${concurrency}\n`))

      let processedCount = 0
      let thresholdsDetectedCount = 0
      let skip = 0

      const startTime = Date.now()

      while (processedCount < toProcess) {
        const take = Math.min(batchSize, toProcess - processedCount)

        // Fetch batch of workouts with streams and user data
        const workouts = await prisma.workout.findMany({
          where: filters,
          orderBy: [{ date: 'asc' }, { id: 'asc' }], // Process chronologically so thresholds evolve correctly
          skip: skip,
          take: take,
          include: {
            user: {
              select: {
                id: true,
                name: true,
                lthr: true,
                ftp: true,
                maxHr: true,
                // Needed for the first max-HR nomination's near-maximal floor
                // (CW-446); without it the backfill can never nominate one.
                dob: true,
                distanceUnits: true
              }
            }
          }
        })

        if (workouts.length === 0) break

        // Which recommendation stays depends on the order, so each athlete's workouts run one by one.
        const byAthlete = new Map<string, any[]>()
        for (const workout of await attachStreamsToWorkouts(workouts, { baselineOnly: true })) {
          const own = byAthlete.get(workout.userId)
          if (own) own.push(workout)
          else byAthlete.set(workout.userId, [workout])
        }
        await processPool(
          [...byAthlete.values()],
          async (workout) => {
            try {
              const results = await thresholdDetectionService.detectThresholdIncreases(workout, {
                dryRun: dryRun,
                noNotify: true, // IMPORTANT: No emails or notifications during backfill
                prismaOverride: prisma
              })

              if (!results) return 0

              let count = 0
              if (results.ftp?.detected) count++
              if (results.lthr?.detected) count++
              if (results.maxHr?.detected) count++
              if (results.thresholdPace?.detected) count++

              return count
            } catch (err) {
              process.exitCode = 1
              console.error(chalk.red(`\n[Error] Workout ${workout.id}:`), err)
              return 0
            }
          },
          concurrency,
          (count) => {
            processedCount++
            thresholdsDetectedCount += count
            const pct = ((processedCount / toProcess) * 100).toFixed(1)
            const elapsed = (Date.now() - startTime) / 1000
            const rate = (processedCount / elapsed).toFixed(1)
            process.stdout.write(
              chalk.gray(
                `\rProgress: ${processedCount}/${toProcess} (${pct}%) | ${rate} w/s | Thresholds: ${thresholdsDetectedCount}`
              )
            )
          }
        )

        skip += workouts.length
      }

      const totalTime = ((Date.now() - startTime) / 1000).toFixed(1)
      console.log('\n\n' + chalk.bold.green('Backfill Complete!'))
      console.log(`Total Time:          ${totalTime}s`)
      console.log(`Workouts Processed:  ${processedCount}`)
      console.log(`Thresholds Detected: ${thresholdsDetectedCount}`)
    } catch (error: any) {
      process.exitCode = 1
      console.error(chalk.red('\nFatal Error:'), error)
    } finally {
      await close()
    }
  })

/**
 * Simple concurrency pool: the groups run in parallel, the items of one group in order
 */
async function processPool<T, R>(
  groups: T[][],
  task: (item: T) => Promise<R>,
  concurrency: number,
  onItemDone: (result: R) => void
): Promise<void> {
  const queue = [...groups]
  const work = async () => {
    for (let group = queue.shift(); group; group = queue.shift()) {
      for (const item of group) onItemDone(await task(item))
    }
  }
  await Promise.all(Array.from({ length: concurrency }, work))
}

export default backfillThresholdsCommand
