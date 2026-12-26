import { getServerSession } from '../../../../utils/session'
import { prisma } from '../../../../utils/db'
import {
  getLibraryAccessContext,
  getReadableLibraryOwnerIds
} from '../../../../utils/library-access'
import { sanitizeSharedPlanWorkout } from '../../../../utils/share-response'
import { planRevision } from '../../../../utils/plans/plan-revision'
import { planWeekday } from '../../../../utils/plans/template-dates'
import { isPlanFullyPublic } from '../../../../../shared/public-plans'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const id = getRouterParam(event, 'id')
  const userId = session.user.id
  const context = getLibraryAccessContext(session.user)
  const ownerIds = getReadableLibraryOwnerIds(context, context.isCoaching ? 'all' : 'athlete')

  const memberships = await prisma.teamMember.findMany({
    where: { userId, status: 'ACTIVE' },
    select: { teamId: true }
  })
  const teamIds = memberships.map((membership) => membership.teamId)

  const plan = await (prisma as any).trainingPlan.findFirst({
    where: {
      id,
      OR: [
        { userId: { in: ownerIds } },
        {
          isTemplate: true,
          visibility: 'PUBLIC',
          accessState: { in: ['FREE', 'RESTRICTED'] }
        },
        ...(teamIds.length > 0
          ? [{ isTemplate: true, visibility: 'TEAM', teamId: { in: teamIds } }]
          : [])
      ]
    },
    include: {
      sampleWeeks: {
        select: {
          weekId: true
        }
      },
      blocks: {
        orderBy: { order: 'asc' },
        include: {
          weeks: {
            orderBy: { weekNumber: 'asc' },
            include: {
              workouts: {
                orderBy: [{ weekIndex: 'asc' }, { dayIndex: 'asc' }]
              }
            }
          }
        }
      }
    }
  })

  if (!plan) {
    throw createError({ statusCode: 404, message: 'Plan not found' })
  }

  const isOwned = ownerIds.includes(plan.userId)
  const isTeamShared =
    plan.visibility === 'TEAM' && Boolean(plan.teamId && teamIds.includes(plan.teamId))

  // Before the changes below, which are not stored.
  const revision = isOwned ? planRevision(plan) : undefined

  if (!isOwned && !isTeamShared) {
    plan.coachNotes = null
    plan.athleteNotes = null
    plan.customInstructions = null
    plan.folderId = null
    plan.goalId = null

    if (!isPlanFullyPublic(plan)) {
      const sampleWeekIds = new Set((plan.sampleWeeks || []).map((entry: any) => entry.weekId))
      plan.blocks = (plan.blocks || [])
        .map((block: any) => ({
          ...block,
          weeks: (block.weeks || []).filter((week: any) => sampleWeekIds.has(week.id))
        }))
        .filter((block: any) => block.weeks.length > 0)
    }
  }

  if (!plan.isTemplate) {
    for (const block of plan.blocks) {
      for (const week of block.weeks) {
        for (const workout of week.workouts) workout.dayIndex = planWeekday(plan, workout)
      }
    }
  }

  // Fallback: Compute indices if missing (for legacy templates not yet backfilled)
  let globalWeekCounter = 1
  for (const block of plan.blocks) {
    for (const week of block.weeks) {
      for (const workout of week.workouts) {
        if (workout.dayIndex === null || workout.weekIndex === null) {
          const date = new Date(workout.date)
          const jsDay = date.getUTCDay()
          workout.dayIndex = jsDay === 0 ? 6 : jsDay - 1
          workout.weekIndex = globalWeekCounter
        }
      }
      globalWeekCounter++
      if (!isOwned && !isTeamShared) {
        week.workouts = week.workouts.map((workout: any) => sanitizeSharedPlanWorkout(workout))
      }
    }
  }

  return { ...plan, isEditable: isOwned, revision }
})
