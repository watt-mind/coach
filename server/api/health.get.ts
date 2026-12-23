import { prisma } from '../utils/db'

export default defineEventHandler(async (event) => {
  const start = performance.now()
  let dbStatus: 'connected' | 'disconnected'
  let error = null

  try {
    // fast query to check db connection
    await prisma.$queryRaw`SELECT 1`
    dbStatus = 'connected'
  } catch (e: any) {
    dbStatus = 'disconnected'
    console.error('[health] Database connection check failed:', e)
    error = 'Database connection error'
    setResponseStatus(event, 503)
  }

  setResponseHeader(event, 'Cache-Control', 'no-cache, no-store, must-revalidate')
  const duration = Math.round(performance.now() - start)

  return {
    status: dbStatus === 'connected' ? 'ok' : 'error',
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development',
    commit: process.env.COMMIT_SHA || null,
    // Which copy of a blue-green deployment answers (scripts/deploy/release.ts).
    release: process.env.RELEASE_SERVICE?.match(/-(blue|green)$/)?.[1] ?? null,
    checks: {
      database: {
        status: dbStatus,
        latency: `${duration}ms`
      }
    },
    error: error ? error : undefined
  }
})
