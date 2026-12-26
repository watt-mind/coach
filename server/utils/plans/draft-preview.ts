import type { Prisma } from '@prisma/client'
import { prisma } from '../db'

const PREVIEW_STATUS = 'PREVIEW'

export const DRAFT_PREVIEW = {
  status: PREVIEW_STATUS
} satisfies Prisma.WeeklyTrainingPlanWhereInput

/** Leaves out draft previews when reading the weekly plans of the live calendar. */
export const NOT_A_DRAFT_PREVIEW = {
  status: { not: PREVIEW_STATUS }
} satisfies Prisma.WeeklyTrainingPlanWhereInput

/** The status of a generated week whose training plan was replaced or ended. */
export const ENDED_WEEK_STATUS = 'ARCHIVED'

/** Leaves out draft previews and the weeks of ended plans. */
export const LIVE_WEEKLY_PLAN = {
  status: { notIn: [PREVIEW_STATUS, ENDED_WEEK_STATUS] }
} satisfies Prisma.WeeklyTrainingPlanWhereInput

/** Whether the plan is not on the athlete's calendar yet, so its weeks are only previewed. */
export function isPreviewOnlyPlan(plan: { status: string; isTemplate?: boolean | null }) {
  return plan.status === 'DRAFT' || plan.isTemplate === true
}

/**
 * Keeps a generated week of a draft apart from the calendar, where every planned workout counts as
 * live. Activating the draft generates its weeks again, so an athlete needs only the latest one.
 */
export async function saveDraftWeekPreview(
  tx: Prisma.TransactionClient,
  weeklyPlan: Prisma.WeeklyTrainingPlanUncheckedCreateInput,
  trainingWeekId: string,
  workouts: Record<string, unknown>[]
) {
  const { userId } = weeklyPlan
  await tx.weeklyTrainingPlan.deleteMany({ where: { userId, status: PREVIEW_STATUS } })
  const previewWorkouts = workouts.map((workout, index) => ({
    id: `preview-${trainingWeekId}-${index + 1}`,
    ...workout,
    trainingWeekId,
    completed: false,
    completionStatus: 'PENDING',
    completedWorkouts: []
  }))
  return tx.weeklyTrainingPlan.create({
    data: {
      ...weeklyPlan,
      status: PREVIEW_STATUS,
      planJson: JSON.parse(
        JSON.stringify({
          ...(weeklyPlan.planJson as object),
          trainingWeekId,
          workouts: previewWorkouts
        })
      )
    }
  })
}

/** Adds the previewed sessions to the week of a draft that they were generated for. */
export async function withDraftPreview<
  T extends { userId: string; status: string; isTemplate: boolean; blocks: any[] }
>(plan: T): Promise<T> {
  if (!isPreviewOnlyPlan(plan)) return plan

  const preview = await prisma.weeklyTrainingPlan.findFirst({
    where: { userId: plan.userId, status: PREVIEW_STATUS },
    orderBy: { createdAt: 'desc' },
    select: { planJson: true }
  })
  const { trainingWeekId, workouts } = (preview?.planJson ?? {}) as {
    trainingWeekId?: string
    workouts?: { date: string }[]
  }
  if (!trainingWeekId || !workouts?.length) return plan

  const sessions = [...workouts].sort((a, b) => a.date.localeCompare(b.date))
  return {
    ...plan,
    blocks: plan.blocks.map((block) => ({
      ...block,
      weeks: block.weeks.map((week: any) =>
        week.id === trainingWeekId
          ? {
              ...week,
              workouts: [...week.workouts.filter((w: any) => w.managedBy === 'USER'), ...sessions]
            }
          : week
      )
    }))
  }
}
