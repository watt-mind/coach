import { createError, defineEventHandler, getRouterParam } from 'h3'
import { prisma } from '../../../../utils/db'
import { buildPublicPlanDetail } from '../../../../utils/public-plan-response'
import { resolveShareTokenAccessMode } from '../../../../utils/public-plans'

export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, 'token')

  if (!token) {
    throw createError({ statusCode: 400, message: 'Share token is required.' })
  }

  const shareToken = await prisma.shareToken.findUnique({
    where: { token },
    include: {
      user: {
        select: {
          name: true,
          image: true,
          publicAuthorSlug: true,
          publicDisplayName: true,
          publicBio: true,
          publicLocation: true,
          publicWebsiteUrl: true,
          publicSocialLinks: true,
          publicCoachingBrand: true,
          visibility: true,
          coachProfileEnabled: true,
          coachProfileSlug: true,
          coachPublicPage: true,
          deactivatedAt: true
        }
      }
    }
  })

  if (
    !shareToken ||
    shareToken.resourceType !== 'TRAINING_PLAN' ||
    shareToken.user?.deactivatedAt
  ) {
    throw createError({ statusCode: 404, message: 'Plan share link not found.' })
  }

  if (shareToken.expiresAt && new Date() > shareToken.expiresAt) {
    throw createError({ statusCode: 410, message: 'Share link has expired.' })
  }

  const plan = await prisma.trainingPlan.findFirst({
    where: {
      id: shareToken.resourceId,
      userId: shareToken.userId
    },
    include: {
      goal: { select: { title: true } },
      user: {
        select: {
          name: true,
          image: true,
          publicAuthorSlug: true,
          publicDisplayName: true,
          publicBio: true,
          publicLocation: true,
          publicWebsiteUrl: true,
          publicSocialLinks: true,
          publicCoachingBrand: true,
          visibility: true,
          coachProfileEnabled: true,
          coachProfileSlug: true,
          coachPublicPage: true
        }
      },
      sampleWeeks: {
        select: { weekId: true }
      },
      blocks: {
        orderBy: { order: 'asc' },
        include: {
          weeks: {
            orderBy: { weekNumber: 'asc' },
            include: {
              workouts: {
                orderBy: [{ dayIndex: 'asc' }, { date: 'asc' }]
              }
            }
          }
        }
      }
    }
  })

  if (!plan) {
    throw createError({ statusCode: 404, message: 'Shared plan no longer exists.' })
  }

  const accessMode =
    resolveShareTokenAccessMode(shareToken.accessMode) === 'FULL' ? 'full' : 'preview'
  const detail = buildPublicPlanDetail(
    {
      ...plan,
      user: shareToken.user || plan.user
    },
    accessMode
  )

  if (accessMode === 'full' && detail.blocks?.length) {
    const workoutIds: string[] = []
    for (const block of detail.blocks) {
      for (const week of block.weeks || []) {
        for (const workout of week.workouts || []) {
          if (typeof workout.id === 'string') workoutIds.push(workout.id)
        }
      }
    }

    if (workoutIds.length > 0) {
      const existingTokens = await prisma.shareToken.findMany({
        where: {
          resourceType: 'PLANNED_WORKOUT',
          resourceId: { in: workoutIds },
          userId: shareToken.userId,
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }]
        },
        select: { resourceId: true, token: true }
      })

      const tokenMap = new Map(existingTokens.map((t) => [t.resourceId, t.token]))
      for (const block of detail.blocks) {
        for (const week of block.weeks || []) {
          for (const workout of week.workouts || []) {
            const workoutToken = typeof workout.id === 'string' ? tokenMap.get(workout.id) : null
            workout.shareToken = workoutToken ? { token: workoutToken } : null
          }
        }
      }
    }
  }

  return { plan: detail }
})
