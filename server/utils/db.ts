import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import pg from 'pg'

const prismaClientPools = new WeakMap<PrismaClient, pg.Pool>()

// The default of pg. Every web, worker and CLI process has a pool of its own, and two releases run
// side by side during a deploy, so more needs a look at the server's max_connections first.
const DEFAULT_DB_POOL_MAX = 10
const DEFAULT_DB_POOL_IDLE_TIMEOUT_MS = 30_000
const DEFAULT_DB_POOL_CONNECTION_TIMEOUT_MS = 30_000

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export function resolveDbPoolConfig(env: NodeJS.ProcessEnv = process.env): pg.PoolConfig {
  return {
    connectionString: env.DATABASE_URL,
    max: parsePositiveInt(env.DB_POOL_MAX, DEFAULT_DB_POOL_MAX),
    idleTimeoutMillis: parsePositiveInt(
      env.DB_POOL_IDLE_TIMEOUT_MS,
      DEFAULT_DB_POOL_IDLE_TIMEOUT_MS
    ),
    connectionTimeoutMillis: parsePositiveInt(
      env.DB_POOL_CONNECTION_TIMEOUT_MS,
      DEFAULT_DB_POOL_CONNECTION_TIMEOUT_MS
    )
  }
}

const prismaClientSingleton = () => {
  const pool = new pg.Pool(resolveDbPoolConfig())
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
