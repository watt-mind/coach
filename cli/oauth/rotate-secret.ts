import { Command } from 'commander'
import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import pg from 'pg'
import { prisma } from '../../server/utils/db'
import { oauthRepository } from '../../server/utils/repositories/oauthRepository'
import chalk from 'chalk'

const rotateSecretCommand = new Command('rotate-secret')
  .description('Rotate the client secret for an OAuth application')
  .requiredOption('--client-id <id>', 'Client ID of the application')
  .option('--prod', 'Use production database')
  .action(async (options) => {
    if (options.prod) {
      const connectionString = process.env.DATABASE_URL_PROD
      if (!connectionString) {
        console.error(chalk.red('DATABASE_URL_PROD is not defined.'))
        process.exit(1)
      }
      console.log(chalk.yellow('⚠️  Using PRODUCTION database.'))
      // The shared client, which the repository uses too, reads this.
      globalThis.prismaGlobalV2 = new PrismaClient({
        adapter: new PrismaPg(new pg.Pool({ connectionString }))
      })
    }

    try {
      const app = await prisma.oAuthApp.findUnique({
        where: { clientId: options.clientId }
      })

      if (!app) {
        console.error(chalk.red(`Application with Client ID ${options.clientId} not found`))
        process.exit(1)
      }

      const newSecret = await oauthRepository.regenerateSecret(app.id, app.ownerId)

      console.log(chalk.green('\n✅ Client secret rotated successfully!'))
      console.log(chalk.gray('--------------------------------------------------'))
      console.log(`${chalk.bold('Name:')}          ${app.name}`)
      console.log(`${chalk.bold('Client ID:')}     ${app.clientId}`)
      console.log(`${chalk.bold('New Secret:')}    ${chalk.yellow(newSecret)}`)
      console.log(chalk.gray('--------------------------------------------------'))
      console.log(chalk.red('IMPORTANT: Copy the secret now, it will not be shown again.'))
      console.log(chalk.gray('--------------------------------------------------\n'))
    } catch (error) {
      console.error(chalk.red('Failed to rotate client secret:'), error)
    } finally {
      await prisma.$disconnect()
    }
  })

export default rotateSecretCommand
