import { prisma } from '../db'
import { DRAFT_PREVIEW } from './draft-preview'

/**
 * Activating a draft takes one unit of the allowance for all of its blocks. This tells whether a
 * block is still owed its workouts from that unit, because its own job failed.
 *
 * A generation leaves an explanation on every week, so a block without one was never generated. It
 * belongs to the activation when it is older than the plan's first generation or draft preview; a
 * block added later is paid for by itself. When no job of the activation got as far as the model,
 * its unit was never taken, and the first retry takes it.
 */
export async function isCoveredByActivation(
  block: {
    trainingPlanId: string
    createdAt: Date
    weeks: Array<{ explanation: string | null }>
  },
  userId: string
): Promise<boolean> {
  if (block.weeks.some((week) => week.explanation)) return false

  const blocks = await prisma.trainingBlock.findMany({
    where: { trainingPlanId: block.trainingPlanId },
    select: { id: true, weeks: { select: { id: true } } }
  })
  const firstGeneration = await prisma.llmUsage.findFirst({
    where: {
      userId,
      operation: 'weekly_plan_generation',
      entityType: 'TrainingBlock',
      entityId: { in: blocks.map((b) => b.id) },
      success: true
    },
    orderBy: { createdAt: 'asc' },
    select: { createdAt: true }
  })
  if (firstGeneration) return firstGeneration.createdAt > block.createdAt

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
  return Boolean(preview)
}
