import { randomUUID } from 'node:crypto'
import { Command, Option } from 'commander'
import { execFileSync } from 'child_process'
import chalk from 'chalk'
import * as fs from 'fs'
import * as path from 'path'
import 'dotenv/config'

const backupCommand = new Command('backup')

backupCommand
  .description('Backup the PostgreSQL database')
  .option('-c, --container <name>', 'Docker container name', 'watts-postgres')
  .option('-o, --output <dir>', 'Backup output directory', './backups')
  .addOption(
    new Option('-f, --format <format>', 'Backup format')
      .choices(['plain', 'custom', 'directory', 'tar'])
      .default('custom')
  )
  .action((options) => {
    console.log(chalk.green('=== PostgreSQL Database Backup ==='))

    const projectRoot = path.resolve(__dirname, '../../')
    const backupDir = path.resolve(projectRoot, options.output)

    const databaseUrl = process.env.DATABASE_URL

    if (!databaseUrl) {
      console.error(chalk.red('Error: DATABASE_URL not found in environment variables'))
      process.exit(1)
    }

    const dbUrlMatch = databaseUrl.match(/postgresql:\/\/([^:]+):([^@]+)@([^:]+):(\d+)\/([^?]+)/)
    if (!dbUrlMatch) {
      console.error(chalk.red('Error: Failed to parse DATABASE_URL'))
      process.exit(1)
    }

    const [, dbUser, dbPassword, dbHost, dbPort, dbName] = dbUrlMatch

    try {
      const psOutput = execFileSync('docker', ['ps', '--format', '{{.Names}}'], {
        encoding: 'utf-8'
      })
      const runningContainers = psOutput.split('\n').map((name) => name.trim())
      if (!runningContainers.includes(options.container)) {
        throw new Error(`Container ${options.container} not running`)
      }
    } catch (error) {
      console.error(chalk.red(`Error: Docker container '${options.container}' is not running`))
      process.exit(1)
    }

    fs.mkdirSync(backupDir, { recursive: true })

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
    const formats = {
      plain: ['-Fp', 'sql'],
      custom: ['-Fc', 'dump'],
      directory: ['-Fd', 'dir'],
      tar: ['-Ft', 'tar']
    } as const
    const [formatFlag, extension] = formats[options.format as keyof typeof formats]
    const backupFile = path.join(backupDir, `${dbName}_${timestamp}.${extension}`)

    console.log(`Container:    ${options.container}`)
    console.log(`Database:     ${dbName}`)
    console.log(`User:         ${dbUser}`)
    console.log(`Format:       ${options.format}`)
    console.log(`Backup file:  ${backupFile}`)
    console.log('')

    console.log(chalk.yellow('Starting backup...'))

    const args = [
      'exec',
      '-e',
      'PGPASSWORD',
      options.container,
      'pg_dump',
      '-U',
      dbUser!,
      '-h',
      'localhost',
      formatFlag
    ]
    const env = { ...process.env, PGPASSWORD: dbPassword }
    let created = false
    try {
      if (options.format === 'directory') {
        // pg_dump -Fd needs a filesystem path inside the container.
        const temporary = `/tmp/coach-backup-${randomUUID()}`
        fs.mkdirSync(backupFile, { mode: 0o700 })
        created = true
        try {
          execFileSync('docker', [...args, '-f', temporary, dbName!], { env })
          execFileSync('docker', ['cp', `${options.container}:${temporary}/.`, backupFile])
        } finally {
          try {
            execFileSync('docker', ['exec', options.container, 'rm', '-rf', '--', temporary])
          } catch {
            console.error(chalk.red(`Could not remove container directory ${temporary}`))
            process.exitCode = 1
          }
        }
      } else {
        const fd = fs.openSync(backupFile, 'wx', 0o600)
        created = true
        try {
          execFileSync('docker', [...args, dbName!], { env, stdio: ['ignore', fd, 'inherit'] })
        } finally {
          fs.closeSync(fd)
        }
        console.log(`Size: ${(fs.statSync(backupFile).size / 1024 / 1024).toFixed(2)} MB`)
      }
      console.log(chalk.green('✓ Backup completed successfully'))
      console.log(`File: ${backupFile}`)
    } catch {
      console.error(chalk.red('✗ Backup failed'))
      if (created) fs.rmSync(backupFile, { recursive: options.format === 'directory', force: true })
      process.exitCode = 1
    }
  })

export default backupCommand
