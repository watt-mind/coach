import { Command } from 'commander'
import chalk from 'chalk'
import { openCliDatabase } from '../database'
import { workoutStreamRepository } from '../../server/utils/repositories/workoutStreamRepository'
import { parseFitFile, extractFitExtrasMeta } from '../../server/utils/fit'

const backfillFitExtrasMetaCommand = new Command('fit-extras-meta')
  .description('Backfill extrasMeta on existing workout streams from stored FitFile binaries')
  .option('--prod', 'Use production database')
  .option('--dry-run', 'Run without writing updates', false)
  .option('--all', 'Recompute even when extrasMeta already exists', false)
  .option('--limit <number>', 'Limit number of FitFiles processed', '500')
  .option('--fitfile-id <id>', 'Process a specific FitFile ID')
  .option('--user <emailOrId>', 'Filter FitFiles by user email or user ID')
  .action(async (options) => {
    const isProd = !!options.prod
    const isDryRun = !!options.dryRun
    const includeAll = !!options.all
    const limit = Math.max(1, parseInt(String(options.limit || '500'), 10) || 500)
    const { prisma, close } = openCliDatabase(isProd)
    try {
      let userId: string | null = null
      if (options.user) {
        const user = await prisma.user.findFirst({
          where: {
            OR: [{ id: String(options.user) }, { email: String(options.user) }]
          },
          select: { id: true, email: true }
        })
        if (!user) {
          console.error(chalk.red(`User not found: ${options.user}`))
          process.exitCode = 1
          return
        }
        userId = user.id
        console.log(chalk.gray(`Filtering by user: ${user.email} (${user.id})`))
      }

      const fitFiles = await prisma.fitFile.findMany({
        where: {
          ...(options.fitfileId ? { id: String(options.fitfileId) } : {}),
          ...(userId ? { userId } : {}),
          workoutId: { not: null }
        },
        select: {
          id: true,
          workoutId: true,
          fileData: true,
          workout: {
            select: {
              streamsV2: { select: { id: true, extrasMeta: true } },
              streams: { select: { id: true, extrasMeta: true } }
            }
          }
        },
        orderBy: { createdAt: 'desc' },
        take: options.fitfileId ? 1 : limit
      })

      if (fitFiles.length === 0) {
        console.log(chalk.yellow('No matching FitFiles found.'))
        return
      }

      console.log(chalk.gray(`Found ${fitFiles.length} FitFile records to evaluate.`))

      const streams = await workoutStreamRepository.findManyByWorkoutIds(
        fitFiles.flatMap((file) => (file.workoutId ? [file.workoutId] : [])),
        { fields: [] }
      )
      let scanned = 0
      let updated = 0
      let skipped = 0
      let failed = 0

      for (const fitFile of fitFiles) {
        scanned++
        const workoutId = fitFile.workoutId
        const stream = workoutId && streams.get(workoutId)
        if (!stream || !fitFile.workout) {
          skipped++
          continue
        }
        const isV2 = stream.id === fitFile.workout.streamsV2?.id
        const row = isV2 ? fitFile.workout.streamsV2 : fitFile.workout.streams
        if (!row || row.id !== stream.id || (!includeAll && row.extrasMeta != null)) {
          skipped++
          continue
        }

        try {
          const fitData = await parseFitFile(Buffer.from(fitFile.fileData))
          const extrasMeta = extractFitExtrasMeta(fitData)

          if (isDryRun) {
            console.log(
              chalk.green(
                `[DRY RUN] Would update extrasMeta for workout ${workoutId} from FitFile ${fitFile.id}`
              )
            )
          } else {
            const args = {
              where: { id: row.id, workoutId: stream.workoutId },
              data: { extrasMeta },
              select: { id: true }
            } as const
            if (isV2) await prisma.workoutStreamV2.update(args)
            else await prisma.workoutStream.update(args)
            if (updated % 25 === 0) process.stdout.write('.')
          }

          updated++
        } catch (error: any) {
          process.exitCode = 1
          failed++
          console.error(
            chalk.red(
              `\nFailed FitFile ${fitFile.id} (workout ${workoutId}): ${error?.message || error}`
            )
          )
        }
      }

      console.log('\n')
      console.log(chalk.bold('Summary:'))
      console.log(`Scanned: ${scanned}`)
      console.log(`Updated: ${updated}`)
      console.log(`Skipped: ${skipped}`)
      console.log(`Failed:  ${failed}`)
    } finally {
      await close()
    }
  })

export default backfillFitExtrasMetaCommand
