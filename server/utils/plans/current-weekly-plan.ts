import { prisma } from '../db'
import { NOT_A_DRAFT_PREVIEW } from './draft-preview'

/**
 * The weekly plan that covers the athlete's day `today`, or else the last one that has ended.
 * `isCurrent` tells which of the two it is.
 */
export async function findWeeklyPlan(userId: string, today: Date) {
  const current = await prisma.weeklyTrainingPlan.findFirst({
    where: {
      userId,
      ...NOT_A_DRAFT_PREVIEW,
      weekStartDate: { lte: today },
      weekEndDate: { gte: today }
    },
    orderBy: [{ status: 'asc' }, { weekStartDate: 'desc' }]
  })
  if (current) return { plan: current, isCurrent: true }

  const ended = await prisma.weeklyTrainingPlan.findFirst({
    where: { userId, ...NOT_A_DRAFT_PREVIEW, weekEndDate: { lt: today } },
    orderBy: [{ weekEndDate: 'desc' }, { status: 'asc' }]
  })
  return { plan: ended, isCurrent: false }
}
