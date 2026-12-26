import { pagesById } from '../pages'
import { openCliDatabase } from '../database'
import { Command } from 'commander'
import chalk from 'chalk'
import 'dotenv/config'

const cleanOrphanedFitCommand = new Command('clean-fit')

cleanOrphanedFitCommand
  .description('Identify and delete orphaned FitFile records (no associated workout)')
  .option('--prod', 'Use production database')
  .option('--dry-run', 'List orphaned files without deleting them')
  .action(async (options) => {
    const isProd = options.prod

    const { prisma, close } = openCliDatabase(isProd)

    try {
      console.log(chalk.gray('Searching for orphaned FitFiles...'))

      const pages = pagesById(({ after, take, orderBy }) =>
        prisma.fitFile.findMany({
          where: { workoutId: null, id: after ? { gt: after } : undefined },
          select: { id: true, filename: true, user: { select: { email: true } } },
          take,
          orderBy
        })
      )
      let found = 0
      let deleted = 0
      for await (const orphaned of pages) {
        found += orphaned.length
        for (const file of orphaned) {
          console.log(
            `- ${chalk.cyan(file.filename)} (User: ${file.user.email}, ID: ${chalk.gray(file.id)})`
          )
        }
        if (!options.dryRun) {
          const result = await prisma.fitFile.deleteMany({
            where: { id: { in: orphaned.map((file) => file.id) }, workoutId: null }
          })
          deleted += result.count
        }
      }
      console.log(
        `Found ${found} orphaned FitFile records. ${options.dryRun ? 'Dry run.' : 'Deleted ' + deleted + '.'}`
      )
    } catch (err: any) {
      process.exitCode = 1
      console.error(chalk.red('Error:'), err.message)
    } finally {
      await close()
    }
  })

export default cleanOrphanedFitCommand
