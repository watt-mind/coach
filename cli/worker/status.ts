import { Command } from 'commander'
import chalk from 'chalk'
import { webhookQueue, pingQueue, streamsQueue } from '../../server/utils/queue'
import { prisma } from '../../server/utils/db'

export const statusCommand = new Command('status')
  .description('Check the status of the webhook, streams, and ping queues')
  .action(async () => {
    try {
      console.log(chalk.blue.bold('Fetching Queue Status...'))

      // --- Webhook Queue ---
      const counts = await webhookQueue.getJobCounts(
        'waiting',
        'active',
        'completed',
        'failed',
        'delayed'
      )

      console.log(chalk.white.bold('\nWebhook Queue Metrics:'))
      console.log(`  ${chalk.cyan('Waiting:')}   ${counts.waiting}`)
      console.log(`  ${chalk.green('Active:')}    ${counts.active}`)
      console.log(`  ${chalk.blue('Completed:')} ${counts.completed}`)
      console.log(`  ${chalk.red('Failed:')}    ${counts.failed}`)
      console.log(`  ${chalk.yellow('Delayed:')}   ${counts.delayed}`)
      console.log(`  ${chalk.gray('Paused:')}    ${(await webhookQueue.isPaused()) ? 'yes' : 'no'}`)

      const workers = await webhookQueue.getWorkers()
      console.log(chalk.white.bold(`  Workers: ${workers.length}`))

      // --- Ping Queue ---
      const pingCounts = await pingQueue.getJobCounts(
        'waiting',
        'active',
        'completed',
        'failed',
        'delayed'
      )

      console.log(chalk.white.bold('\nPing Queue Metrics:'))
      console.log(`  ${chalk.cyan('Waiting:')}   ${pingCounts.waiting}`)
      console.log(`  ${chalk.green('Active:')}    ${pingCounts.active}`)
      console.log(`  ${chalk.blue('Completed:')} ${pingCounts.completed}`)
      console.log(`  ${chalk.red('Failed:')}    ${pingCounts.failed}`)
      console.log(`  ${chalk.yellow('Delayed:')}   ${pingCounts.delayed}`)
      console.log(`  ${chalk.gray('Paused:')}    ${(await pingQueue.isPaused()) ? 'yes' : 'no'}`)

      const pingWorkers = await pingQueue.getWorkers()
      console.log(chalk.white.bold(`  Workers: ${pingWorkers.length}`))

      // --- Streams Queue ---
      const streamCounts = await streamsQueue.getJobCounts(
        'waiting',
        'active',
        'completed',
        'failed',
        'delayed'
      )

      console.log(chalk.white.bold('\nStreams Queue Metrics:'))
      console.log(`  ${chalk.cyan('Waiting:')}   ${streamCounts.waiting}`)
      console.log(`  ${chalk.green('Active:')}    ${streamCounts.active}`)
      console.log(`  ${chalk.blue('Completed:')} ${streamCounts.completed}`)
      console.log(`  ${chalk.red('Failed:')}    ${streamCounts.failed}`)
      console.log(`  ${chalk.yellow('Delayed:')}   ${streamCounts.delayed}`)
      console.log(`  ${chalk.gray('Paused:')}    ${(await streamsQueue.isPaused()) ? 'yes' : 'no'}`)

      const streamWorkers = await streamsQueue.getWorkers()
      console.log(chalk.white.bold(`  Workers: ${streamWorkers.length}`))
    } catch (error: any) {
      console.error(chalk.red('Failed to fetch queue status:'), error)
    } finally {
      await Promise.all([webhookQueue.close(), pingQueue.close(), streamsQueue.close()])
      await prisma.$disconnect()
      process.exit(0)
    }
  })
