import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import pg from 'pg'
import chalk from 'chalk'

export function openCliDatabase(prod: boolean) {
  const variable = prod ? 'DATABASE_URL_PROD' : 'DATABASE_URL'
  const connectionString = process.env[variable]
  if (!connectionString) throw new Error(`${variable} is not defined.`)

  const previous = globalThis.prismaGlobalV2
  const pool = new pg.Pool({ connectionString })
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
  // Already-imported repositories resolve their client through the db proxy.
  globalThis.prismaGlobalV2 = prisma
  console.log(
    prod ? chalk.yellow('Using PRODUCTION database.') : chalk.blue('Using DEVELOPMENT database.')
  )
  return {
    prisma,
    async close() {
      globalThis.prismaGlobalV2 = previous
      try {
        await prisma.$disconnect()
      } finally {
        await pool.end()
      }
    }
  }
}
