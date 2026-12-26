import { openCliDatabase } from '../database'
import { Command } from 'commander'
import 'dotenv/config'
import { oauthRepository } from '../../server/utils/repositories/oauthRepository'
import chalk from 'chalk'

const rotateSecretCommand = new Command('rotate-secret')
  .description('Rotate the client secret for an OAuth application')
  .requiredOption('--client-id <id>', 'Client ID of the application')
  .option('--prod', 'Use production database')
  .action(async (options) => {
    const { prisma, close } = openCliDatabase(options.prod)

    try {
      const app = await prisma.oAuthApp.findUnique({
        where: { clientId: options.clientId }
      })

      if (!app) {
        console.error(chalk.red(`Application with Client ID ${options.clientId} not found`))
        process.exitCode = 1
        return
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
      process.exitCode = 1
      console.error(chalk.red('Failed to rotate client secret:'), error)
    } finally {
      await close()
    }
  })

export default rotateSecretCommand
