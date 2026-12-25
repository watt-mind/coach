import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import pg from 'pg'

const prismaClientPools = new WeakMap<PrismaClient, pg.Pool>()

const prismaClientSingleton = () => {
  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL
  })
  const adapter = new PrismaPg(pool)
  const client = new PrismaClient({ adapter })
  prismaClientPools.set(client, pool)
  return client
}

declare global {
  var prismaGlobalV2: undefined | ReturnType<typeof prismaClientSingleton>
  var prismaPoolGlobalV2: undefined | WeakMap<PrismaClient, pg.Pool>
}

const poolsByClient = globalThis.prismaPoolGlobalV2 ?? prismaClientPools
if (process.env.NODE_ENV !== 'production') globalThis.prismaPoolGlobalV2 = poolsByClient

const internalPrisma = globalThis.prismaGlobalV2 ?? prismaClientSingleton()
if (prismaClientPools.has(internalPrisma) && !poolsByClient.has(internalPrisma)) {
  poolsByClient.set(internalPrisma, prismaClientPools.get(internalPrisma)!)
}

// Use a Proxy to allow the prisma export to always point to the "current" global instance.
// This is critical for CLI tools that switch between development and production databases
// after modules have already been loaded.
export const prisma = new Proxy({} as typeof internalPrisma, {
  get(target, prop) {
    const activePrisma = globalThis.prismaGlobalV2 ?? internalPrisma
    const value = (activePrisma as any)[prop]
    if (typeof value === 'function') {
      return value.bind(activePrisma)
    }
    return value
  }
})

export async function closeDb() {
  const activePrisma = globalThis.prismaGlobalV2 ?? internalPrisma
  const pool = poolsByClient.get(activePrisma)
  try {
    await activePrisma.$disconnect()
  } finally {
    if (pool) {
      poolsByClient.delete(activePrisma)
      await pool.end()
    }
    if (globalThis.prismaGlobalV2 === activePrisma) {
      globalThis.prismaGlobalV2 = undefined
    }
  }
}

if (process.env.NODE_ENV !== 'production') globalThis.prismaGlobalV2 = internalPrisma
