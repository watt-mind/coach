import { getServerSession } from '../../utils/session'
import { rejectWhileActingAsAthlete } from '../../utils/acting-as-athlete'
import { prisma } from '../../utils/db'
import { Prisma } from '@prisma/client'
import { ANALYSIS_NOTICE_ICON } from '../../utils/workout-analysis-notification'
import { workoutRepository } from '../../utils/repositories/workoutRepository'
import { activityRecommendationRepository } from '../../utils/repositories/activityRecommendationRepository'
import { reportRepository } from '../../utils/repositories/reportRepository'
import { recommendationRepository } from '../../utils/repositories/recommendationRepository'
import { scoreTrendExplanationRepository } from '../../utils/repositories/scoreTrendExplanationRepository'

defineRouteMeta({
  openAPI: {
    tags: ['Profile'],
    summary: 'Wipe AI Analysis & Recommendations',
    description: 'Removes all AI-generated workout analysis, recommendations, and reports.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                counts: {
                  type: 'object',
                  properties: {
                    workouts: { type: 'integer' },
                    recommendations: { type: 'integer' },
                    planAdherence: { type: 'integer' },
                    reports: { type: 'integer' }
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

  if (!session?.user) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }
  rejectWhileActingAsAthlete(session)

  const userId: string = (session.user as any).id

  // 1. Clear Workout AI Analysis
  const workoutsUpdate = await workoutRepository.updateMany(
    { userId },
    {
      aiAnalysis: null,
      aiAnalysisJson: Prisma.DbNull,
      aiAnalysisStatus: 'NOT_STARTED',
      aiAnalyzedAt: null,
      overallScore: null,
      technicalScore: null,
      effortScore: null,
      pacingScore: null,
      executionScore: null,
      overallQualityExplanation: null,
      technicalExecutionExplanation: null,
      effortManagementExplanation: null,
      pacingStrategyExplanation: null,
      executionConsistencyExplanation: null
    }
  )

  // 2. Delete Activity Recommendations
  // Since we don't have a bulk delete in the repo yet, we'll use prisma but the pattern is established.
  // Actually I should add deleteMany to activityRecommendationRepository if needed.
  const recommendationsDelete = await prisma.activityRecommendation.deleteMany({
    where: { userId }
  })

  // 3. Delete Plan Adherence Analysis
  const planAdherenceDelete = await prisma.planAdherence.deleteMany({
    where: {
      workout: {
        userId: userId
      }
    }
  })

  // 4. Delete Reports (excluding ATHLETE_PROFILE)
  const reportsDelete = await reportRepository.deleteNonProfileReports(userId)

  // 5. Delete Score Trend Explanations
  const scoreTrendsDelete = await scoreTrendExplanationRepository.deleteMany(userId)

  // 6. Delete General Recommendations
  const recommendationsListDelete = await recommendationRepository.clearAll(userId)

  // 7. Delete the notifications about them, which would open nothing
  await prisma.userNotification.deleteMany({
    where: {
      userId,
      OR: [
        { link: { startsWith: '/recommendations' } },
        { link: { startsWith: '/activities/' }, icon: ANALYSIS_NOTICE_ICON }
      ]
    }
  })

  return {
    success: true,
    counts: {
      workouts: workoutsUpdate.count,
      recommendations: recommendationsDelete.count,
      planAdherence: planAdherenceDelete.count,
      reports: reportsDelete.count,
      scoreTrends: scoreTrendsDelete.count,
      recommendationsList: recommendationsListDelete.count
    }
  }
})
