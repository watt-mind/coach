import { prisma } from '../db'
import { isRetryAttempt, type TaskAttemptContext } from '../task-retry'

/**
 * Whether an earlier attempt of a retried task run already took its unit of the allowance. The
 * attempt can fail after the model has answered, and its retry must not take another one.
 */
export async function hasRetriedRunUsage(options: {
  userId: string
  entityId: string
  /** Several when one unit covers calls that are logged under different operations. */
  operation: string | string[]
  requestedAt?: string
  attempt?: TaskAttemptContext
}): Promise<boolean> {
  if (!options.requestedAt || !isRetryAttempt(options.attempt)) return false

  const earlier = await prisma.llmUsage.findFirst({
    where: {
      userId: options.userId,
      entityId: options.entityId,
      operation: Array.isArray(options.operation) ? { in: options.operation } : options.operation,
      success: true,
      counted: true,
      createdAt: { gte: new Date(options.requestedAt) }
    },
    select: { id: true }
  })
  return Boolean(earlier)
}

/** `errorType` of a successful call whose run ended without a result. */
const RELEASED_RUN = 'run_failed'

/** Failed attempts a day that give their unit back. Above it, failing is no longer free. */
const MAX_RELEASED_ATTEMPTS_PER_DAY = 10

/** A run that ends without a result gives back the unit of the allowance that it took itself. */
export async function releaseRunUsage(options: {
  userId: string
  operation: string
  usageId: string
}) {
  try {
    await release(options)
  } catch (error) {
    // The failure of the run is what matters to the caller.
    console.error('[Quota] Failed to release the usage of a failed run:', error)
  }
}

async function release(options: { userId: string; operation: string; usageId: string }) {
  const releasedAttempts = await prisma.llmUsage.count({
    where: {
      userId: options.userId,
      operation: options.operation,
      errorType: RELEASED_RUN,
      createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) }
    }
  })
  if (releasedAttempts >= MAX_RELEASED_ATTEMPTS_PER_DAY) return

  await prisma.llmUsage.updateMany({
    where: { id: options.usageId, counted: true },
    data: { counted: false, errorType: RELEASED_RUN }
  })
}

/**
 * An attempt that ends without a report gives back what it took. The next attempt of the report
 * takes a unit of its own, and until then the unfinished report holds it.
 */
export function releaseReportUsage(reportId: string, options?: ReleaseOptions) {
  return releaseResultUsage('Report', reportId, options)
}

/** The same for a recommendation. Like a report, each one belongs to a single request. */
export function releaseRecommendationUsage(recommendationId: string, options?: ReleaseOptions) {
  return releaseResultUsage('ActivityRecommendation', recommendationId, options)
}

/** `rethrow` is for a caller that tries again after a database error. */
type ReleaseOptions = { rethrow?: boolean; usageId?: string }

async function releaseResultUsage(entityType: string, entityId: string, options?: ReleaseOptions) {
  try {
    const usages = await prisma.llmUsage.findMany({
      where: { id: options?.usageId, entityType, entityId, success: true, counted: true },
      select: { id: true, userId: true, operation: true }
    })
    for (const { id, userId, operation } of usages) {
      if (userId) await release({ userId, operation, usageId: id })
    }
  } catch (error) {
    if (options?.rethrow) throw error
    console.error(`[Quota] Failed to release the usage of a failed ${entityType}:`, error)
  }
}
