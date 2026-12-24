import { prisma } from '../db'

/**
 * Whether an earlier attempt of a retried task run already took its unit of the allowance. The
 * attempt can fail after the model has answered, and its retry must not take another one.
 */
export async function hasRetriedRunUsage(options: {
  userId: string
  entityId: string
  operation: string
  requestedAt?: string
  attemptNumber?: number
}): Promise<boolean> {
  if (!options.requestedAt || (options.attemptNumber ?? 1) <= 1) return false

  const earlier = await prisma.llmUsage.findFirst({
    where: {
      userId: options.userId,
      entityId: options.entityId,
      operation: options.operation,
      success: true,
      counted: true,
      createdAt: { gte: new Date(options.requestedAt) }
    },
    select: { id: true }
  })
  return Boolean(earlier)
}

/** A run that ends without a result gives its unit of the allowance back. */
export async function releaseRunUsage(options: {
  userId: string
  entityId: string
  operation: string
  since: Date
}) {
  try {
    await prisma.llmUsage.updateMany({
      where: {
        userId: options.userId,
        entityId: options.entityId,
        operation: options.operation,
        success: true,
        counted: true,
        createdAt: { gte: options.since }
      },
      data: { counted: false }
    })
  } catch (error) {
    // The failure of the run is what matters to the caller.
    console.error('[Quota] Failed to release the usage of a failed run:', error)
  }
}
