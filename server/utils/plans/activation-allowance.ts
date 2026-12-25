import { prisma } from '../db'
import { listActiveTaskRuns } from '../task-dispatcher'
import { DRAFT_PREVIEW } from './draft-preview'

/**
 * One activation of a draft takes one unit of the allowance, shared by all of its blocks:
 *
 * - The first block that gets an answer from the model takes the unit, whichever it is and however
 *   many are generated at once (`takeActivationUnit`).
 * - A block whose own job failed is generated again from that unit, a limited number of times.
 * - While a job for a block is under way, another request gets that job (`findActiveBlockJob`).
 */

/** Calls to the model that a block gets for nothing. A run makes up to two, and is tried again. */
const MAX_FREE_CALLS_PER_BLOCK = 10

const GENERATED_BLOCK = {
  operation: 'weekly_plan_generation',
  entityType: 'TrainingBlock',
  success: true
}

export type BlockAllowance =
  /** The request pays for itself. */
  | 'own'
  /** The activation has not taken its unit yet. */
  | 'shared'
  /** The activation has taken its unit, and owes the block its workouts. */
  | 'covered'

/**
 * A generation leaves an explanation on every week, so a block without one was never generated. It
 * belongs to the activation when it is older than the plan's first generation or draft preview; a
 * block added later is paid for by itself.
 */
export async function getBlockAllowance(
  block: {
    id: string
    trainingPlanId: string
    createdAt: Date
    weeks: Array<{ explanation: string | null }>
    plan: { status: string }
  },
  userId: string
): Promise<BlockAllowance> {
  if (block.plan.status !== 'ACTIVE' || block.weeks.some((week) => week.explanation)) return 'own'

  const blocks = await prisma.trainingBlock.findMany({
    where: { trainingPlanId: block.trainingPlanId },
    select: { id: true, weeks: { select: { id: true } } }
  })
  const firstGeneration = await prisma.llmUsage.findFirst({
    where: { userId, ...GENERATED_BLOCK, entityId: { in: blocks.map((b) => b.id) } },
    orderBy: { createdAt: 'asc' },
    select: { createdAt: true }
  })
  if (firstGeneration && firstGeneration.createdAt <= block.createdAt) return 'own'
  if (!firstGeneration) {
    // The preview of a week has used the allowance for the activation of its draft.
    const preview = await prisma.weeklyTrainingPlan.findFirst({
      where: {
        userId,
        ...DRAFT_PREVIEW,
        createdAt: { gt: block.createdAt },
        OR: blocks.flatMap((b) =>
          b.weeks.map((week) => ({
            planJson: { path: ['trainingWeekId'], equals: week.id }
          }))
        )
      },
      select: { id: true }
    })
    if (!preview) return 'shared'
  }

  const freeCalls = await prisma.llmUsage.count({
    where: {
      userId,
      operation: GENERATED_BLOCK.operation,
      entityType: GENERATED_BLOCK.entityType,
      entityId: block.id,
      counted: false
    }
  })
  return freeCalls < MAX_FREE_CALLS_PER_BLOCK ? 'covered' : 'own'
}

/**
 * Makes a generation, logged as not counted, the one that takes the unit of its activation, unless
 * another block of the plan was generated before it since the activation began at `since`.
 */
export async function takeActivationUnit(options: {
  userId: string
  trainingPlanId: string
  usageId: string
  since: Date
}): Promise<void> {
  const { userId, trainingPlanId, usageId, since } = options
  await prisma.$transaction(async (tx) => {
    // Blocks that finish at the same time take turns, so that only one of them takes the unit.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`plan-activation:${trainingPlanId}`}))`
    const blocks = await tx.trainingBlock.findMany({
      where: { trainingPlanId },
      select: { id: true }
    })
    const first = await tx.llmUsage.findFirst({
      where: {
        userId,
        ...GENERATED_BLOCK,
        entityId: { in: blocks.map((block) => block.id) },
        createdAt: { gte: since }
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true }
    })
    if (first?.id !== usageId) return
    await tx.llmUsage.update({ where: { id: usageId }, data: { counted: true } })
  })
}

const blockTag = (blockId: string) => `training-block:${blockId}`

/** How every job for a block is dispatched, so that `findActiveBlockJob` finds it. */
export function blockJobOptions(userId: string, blockId: string) {
  return { tags: [`user:${userId}`, blockTag(blockId)], concurrencyKey: userId }
}

export async function findActiveBlockJob(userId: string, blockId: string) {
  const runs = await listActiveTaskRuns('generate-training-block', userId)
  return runs.find((run) => run.tags.includes(blockTag(blockId))) ?? null
}
