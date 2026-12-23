import { Command } from 'commander'
import chalk from 'chalk'
import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import pg from 'pg'
import {
  ORPHANED_LLM_USAGE_WITH_CONTENT,
  REDACTED_LLM_USAGE
} from '../../server/utils/llm-usage-redaction'

const BATCH_SIZE = 500

/** Counts the affected rows and, with `apply`, clears their content in batches. */
export async function redactOrphanedLlmUsage(
  prisma: Pick<PrismaClient, 'llmUsage'>,
  { apply = false } = {}
) {
  const found = await prisma.llmUsage.count({ where: ORPHANED_LLM_USAGE_WITH_CONTENT })
  let redacted = 0
  while (apply) {
    const batch = await prisma.llmUsage.findMany({
      where: ORPHANED_LLM_USAGE_WITH_CONTENT,
      select: { id: true },
      take: BATCH_SIZE
    })
    if (batch.length === 0) break
    const { count } = await prisma.llmUsage.updateMany({
      where: { id: { in: batch.map((row) => row.id) }, userId: null },
      data: REDACTED_LLM_USAGE
    })
    redacted += count
  }
  return { found, redacted }
}

const redactOrphanedCommand = new Command('redact-orphaned')
  .description('Clear prompts, responses and other content of LLM usage rows without a user')
  .option('--prod', 'Use production database')
  .option('--apply', 'Write the changes (default: only count the affected rows)')
  .action(async (options) => {
    const connectionString = options.prod ? process.env.DATABASE_URL_PROD : process.env.DATABASE_URL

    if (options.prod) {
      console.log(chalk.yellow('⚠️  Using PRODUCTION database.'))
    } else {
      console.log(chalk.blue('Using DEVELOPMENT database.'))
    }

    if (!connectionString) {
      console.error(chalk.red('Error: Database connection string is not defined.'))
      process.exit(1)
    }

    const pool = new pg.Pool({ connectionString })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })

    try {
      const { found, redacted } = await redactOrphanedLlmUsage(prisma, { apply: options.apply })
      console.log(`Rows without a user that still have content: ${found}`)
      if (options.apply) console.log(chalk.green(`Redacted ${redacted} row(s).`))
      else console.log(chalk.yellow('Dry run. Run again with --apply to redact them.'))
    } catch (error: any) {
      console.error(chalk.red('Redaction failed:'), error?.code ?? error?.name)
      process.exitCode = 1
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

export default redactOrphanedCommand
