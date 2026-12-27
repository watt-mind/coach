import { getQuery } from 'h3'
import { getDeepHealth } from '../utils/deep-health'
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

  const duration = Math.round(performance.now() - start)

  // For releases (scripts/deploy/vm/deploy.sh). It never changes the status: this address also
  // decides if the app is up, and a short problem with Redis or storage must not take it down.
  const deep = getQuery(event).deep === '1' ? await getDeepHealth() : undefined

  setResponseHeader(event, 'Cache-Control', 'no-cache, no-store, must-revalidate')

  return {
    status: dbStatus === 'connected' ? 'ok' : 'error',
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development',
    commit: process.env.COMMIT_SHA || null,
    // Which copy of a blue-green deployment answers (scripts/deploy/vm/deploy.sh).
    release: process.env.RELEASE_SERVICE?.match(/-(blue|green)$/)?.[1] ?? null,
    checks: {
      database: {
        status: dbStatus,
        latency: `${duration}ms`
      },
      ...deep
    },
    error: error ? error : undefined
  }
})
