import { defineEventHandler, createError } from 'h3'
import { getServerSession } from '../../utils/session'
import { prisma } from '../../utils/db'
import { getUserLocalDate, getUserTimezone } from '../../utils/date'
import { getUserEntitlements } from '../../utils/entitlements'
import { workoutRepository } from '../../utils/repositories/workoutRepository'
import { nutritionRepository } from '../../utils/repositories/nutritionRepository'

defineRouteMeta({
  openAPI: {
    tags: ['Orchestration'],
    summary: 'Get orchestration metadata',
    description: 'Returns status and timestamps for various background tasks and data syncs.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                metadata: {
                  type: 'object',
                  additionalProperties: {
                    type: 'object',
                    properties: {
                      lastSync: { type: 'string', format: 'date-time', nullable: true },
                      isUpToDate: { type: 'boolean', nullable: true },
                      pendingCount: { type: 'integer', nullable: true },
                      totalCount: { type: 'integer', nullable: true },
                      duplicateCount: { type: 'integer', nullable: true }
                    }
                  }
                }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user?.email) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }

  const userEmail = session.user.email

  // Get the actual userId from the database
  const user = await prisma.user.findUnique({
    where: { email: userEmail },
    select: { id: true }
  })

  if (!user) {
    throw createError({
      statusCode: 404,
      message: 'User not found'
    })
  }

  const userId = user.id
  const entitlements = getUserEntitlements(user as any)

  try {
    // Fetch metadata for all tasks
    const [lastAnalyzedWorkout, lastAnalyzedNutrition, integrationStats] = await Promise.all([
      // Last analyzed workout (excluding duplicates)
      workoutRepository
        .getForUser(userId, {
          where: {
            aiAnalysisStatus: 'COMPLETED'
          },
          select: {
            aiAnalyzedAt: true
          },
          orderBy: { aiAnalyzedAt: 'desc' },
          limit: 1
        })
        .then((res) => res[0]),

      // Last analyzed nutrition
      nutritionRepository
        .getForUser(userId, {
          where: {
            aiAnalysisStatus: 'COMPLETED'
          },
          select: {
            aiAnalyzedAt: true
          },
          orderBy: { aiAnalyzedAt: 'desc' },
          limit: 1
        })
        .then((res) => res[0]),

      // Integration sync times
      prisma.integration.findMany({
        where: { userId },
        select: {
          provider: true,
          lastSyncAt: true
        }
      })
    ])

    // Count pending analyses and totals
    const [
      workoutPendingCount,
      nutritionPendingCount,
      totalWorkouts,
      totalNutrition,
      totalWithDuplicates
    ] = await Promise.all([
      workoutRepository.count(userId, {
        includeDuplicates: false,
        where: {
          OR: [
            { aiAnalysisStatus: 'NOT_STARTED' },
            { aiAnalysisStatus: 'PENDING' },
            { aiAnalysisStatus: null }
          ]
        }
      }),
      nutritionRepository.count(userId, {
        where: {
          OR: [
            { aiAnalysisStatus: 'NOT_STARTED' },
            { aiAnalysisStatus: 'PENDING' },
            { aiAnalysisStatus: null }
          ]
        }
      }),
      workoutRepository.count(userId, { includeDuplicates: false }),
      nutritionRepository.count(userId),
      workoutRepository.count(userId, { includeDuplicates: true })
    ])

    const duplicateCount = totalWithDuplicates - totalWorkouts

    // Cap pending counts for FREE users
    const workoutPending =
      entitlements.tier === 'FREE' ? Math.min(workoutPendingCount, 10) : workoutPendingCount
    const nutritionPending =
      entitlements.tier === 'FREE' ? Math.min(nutritionPendingCount, 10) : nutritionPendingCount

    // Build metadata object
    const metadata: Record<string, any> = {}

    // Integration metadata
    integrationStats.forEach((int) => {
      const taskId = `ingest-${int.provider}`
      metadata[taskId] = {
        lastSync: int.lastSyncAt
      }
    })

    // Deduplication metadata
    metadata['deduplicate-workouts'] = {
      duplicateCount: duplicateCount,
      totalCount: totalWorkouts + duplicateCount,
      isUpToDate: duplicateCount === 0
    }

    // Get latest workout/nutrition dates for comparison
    const [latestWorkout, latestNutrition] = await Promise.all([
      workoutRepository.getMostRecent(userId),
      nutritionRepository.getMostRecent(userId)
    ])

    // Workout analysis metadata
    // Up to date only if no pending count AND latest workout has been analyzed
    const workoutAnalysisUpToDate =
      workoutPending === 0 &&
      totalWorkouts > 0 &&
      (!latestWorkout ||
        !lastAnalyzedWorkout ||
        lastAnalyzedWorkout.aiAnalyzedAt! >= latestWorkout.createdAt)

    metadata['analyze-workouts'] = {
      pendingCount: workoutPending,
      totalCount: totalWorkouts,
      lastSync: lastAnalyzedWorkout?.aiAnalyzedAt || null,
      isUpToDate: workoutAnalysisUpToDate,
      latestDataDate: latestWorkout?.date || null
    }

    // Nutrition analysis metadata
    const nutritionAnalysisUpToDate =
      nutritionPending === 0 &&
      totalNutrition > 0 &&
      (!latestNutrition ||
        !lastAnalyzedNutrition ||
        lastAnalyzedNutrition.aiAnalyzedAt! >= latestNutrition.createdAt)

    metadata['analyze-nutrition'] = {
      pendingCount: nutritionPending,
      totalCount: totalNutrition,
      lastSync: lastAnalyzedNutrition?.aiAnalyzedAt || null,
      isUpToDate: nutritionAnalysisUpToDate,
      latestDataDate: latestNutrition?.date || null
    }

    // Profile generation metadata - check if profile is current
    const lastProfile = await prisma.report.findFirst({
      where: {
        userId,
        type: 'ATHLETE_PROFILE',
        status: 'COMPLETED'
      },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true }
    })

    // Profile is up to date if generated after latest analyzed workout/nutrition
    // AND after the latest actual workout/nutrition was created (ingested)
    const profileUpToDate =
      lastProfile &&
      (!lastAnalyzedWorkout ||
        !lastAnalyzedWorkout.aiAnalyzedAt ||
        lastProfile.createdAt >= lastAnalyzedWorkout.aiAnalyzedAt) &&
      (!lastAnalyzedNutrition ||
        !lastAnalyzedNutrition.aiAnalyzedAt ||
        lastProfile.createdAt >= lastAnalyzedNutrition.aiAnalyzedAt) &&
      (!latestWorkout || lastProfile.createdAt >= latestWorkout.createdAt) &&
      (!latestNutrition || lastProfile.createdAt >= latestNutrition.createdAt)

    metadata['generate-athlete-profile'] = {
      lastSync: lastProfile?.createdAt || null,
      isUpToDate: !!profileUpToDate
    }

    // Workout report metadata - should cover last 7 days
    const lastWorkoutReport = await prisma.report.findFirst({
      where: {
        userId,
        type: 'WEEKLY',
        status: 'COMPLETED'
      },
      orderBy: { createdAt: 'desc' },
      select: {
        createdAt: true,
        dateRangeEnd: true
      }
    })

    // Report is up to date if it covers data through at least 24 hours ago
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000)
    const workoutReportUpToDate =
      lastWorkoutReport &&
      lastWorkoutReport.dateRangeEnd &&
      new Date(lastWorkoutReport.dateRangeEnd) >= oneDayAgo

    metadata['generate-weekly-workout-report'] = {
      lastSync: lastWorkoutReport?.createdAt || null,
      isUpToDate: !!workoutReportUpToDate
    }

    // Nutrition report metadata (for now, same as workout report)
    metadata['generate-weekly-nutrition-report'] = {
      lastSync: lastWorkoutReport?.createdAt || null,
      isUpToDate: !!workoutReportUpToDate
    }

    // Plan metadata - should cover current/upcoming week
    const lastPlan = await prisma.report.findFirst({
      where: {
        userId,
        type: 'WEEKLY_PLAN',
        status: 'COMPLETED'
      },
      orderBy: { createdAt: 'desc' },
      select: {
        createdAt: true,
        dateRangeStart: true,
        dateRangeEnd: true
      }
    })

    // Plan is up to date if it covers today through at least 3 days from now
    const timezone = await getUserTimezone(userId)
    const today = getUserLocalDate(timezone)
    const threeDaysFromNow = new Date(today.getTime() + 3 * 24 * 60 * 60 * 1000)

    const planUpToDate =
      lastPlan &&
      lastPlan.dateRangeStart &&
      lastPlan.dateRangeEnd &&
      new Date(lastPlan.dateRangeStart) <= today &&
      new Date(lastPlan.dateRangeEnd) >= threeDaysFromNow

    metadata['generate-weekly-plan'] = {
      lastSync: lastPlan?.createdAt || null,
      isUpToDate: !!planUpToDate
    }

    // Today's training metadata - should be for today
    const lastRecommendation = await prisma.activityRecommendation.findFirst({
      where: {
        userId,
        status: 'COMPLETED',
        // After a flight over the date line there can be advice for tomorrow already
        date: today
      },
      select: { date: true }
    })

    metadata['generate-daily-recommendations'] = {
      lastSync: lastRecommendation?.date || null,
      isUpToDate: !!lastRecommendation
    }

    return {
      success: true,
      metadata
    }
  } catch (error: any) {
    if (error?.statusCode && error.statusCode < 500) throw error
    console.error('Error fetching task metadata:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to fetch metadata'
    })
  }
})
