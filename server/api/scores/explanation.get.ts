import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
import { getUserTimezone } from '../../utils/date'
import { describesChangedWorkout, getTrendWorkouts } from '../../utils/score-trends'

defineRouteMeta({
  openAPI: {
    tags: ['Scores'],
    summary: 'Get score explanation',
    description: 'Returns an AI-generated explanation for a specific score trend.',
    inputSchema: [
      {
        name: 'type',
        in: 'query',
        required: true,
        schema: { type: 'string', enum: ['nutrition', 'workout'] }
      },
      {
        name: 'period',
        in: 'query',
        required: true,
        schema: { type: 'integer' }
      },
      {
        name: 'metric',
        in: 'query',
        required: true,
        schema: { type: 'string' }
      },
      {
        name: 'score',
        in: 'query',
        description: 'The score shown now. An explanation of another one is not returned.',
        schema: { type: 'number' }
      }
    ],
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                analysis: { type: 'object', nullable: true },
                score: { type: 'number', nullable: true },
                period: { type: 'integer', nullable: true },
                cached: { type: 'boolean' },
                generatedAt: { type: 'string', format: 'date-time', nullable: true },
                expiresAt: { type: 'string', format: 'date-time', nullable: true },
                generating: { type: 'boolean', nullable: true }
              }
            }
          }
        }
      },
      400: { description: 'Missing required parameters' },
      401: { description: 'Unauthorized' }
    }
  }
})

/** Whether a workout that the explanation was written from was changed or removed since. */
async function isWorkoutChanged(userId: string, period: number, analysisData: unknown) {
  // Those of nutrition and older ones do not know their workouts
  if (!(analysisData as any)?.workoutFingerprints) return false
  const timezone = await getUserTimezone(userId)
  const workouts = await getTrendWorkouts(userId, timezone, period)
  return describesChangedWorkout(analysisData, workouts, timezone)
}

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['performance:read'])

  const query = getQuery(event)
  const { type, period, metric, score } = query as {
    type: string
    period: string
    metric: string
    score?: string
  }

  if (!type || !period || !metric) {
    throw createError({
      statusCode: 400,
      message: 'Missing required parameters: type, period, metric'
    })
  }

  const periodNum = parseInt(period)
  if (isNaN(periodNum)) {
    throw createError({
      statusCode: 400,
      message: 'Period must be a number'
    })
  }

  try {
    // Try to find existing valid explanation
    const explanation = await prisma.scoreTrendExplanation.findUnique({
      where: {
        userId_type_period_metric: {
          userId: user.id,
          type,
          period: periodNum,
          metric
        }
      }
    })

    // An explanation of another score was written before the data behind it changed
    const isOfShownScore =
      score === undefined || Math.abs((explanation?.score ?? NaN) - Number(score)) < 0.05

    // If explanation exists and hasn't expired, return it
    if (
      explanation &&
      explanation.expiresAt > new Date() &&
      isOfShownScore &&
      !(await isWorkoutChanged(user.id, periodNum, explanation.analysisData))
    ) {
      const { workoutFingerprints: _, ...analysis } = explanation.analysisData as any
      return {
        analysis,
        score: explanation.score,
        period: explanation.period,
        cached: true,
        generatedAt: explanation.generatedAt,
        expiresAt: explanation.expiresAt
      }
    }

    // If no valid explanation exists, return empty state
    // We no longer auto-trigger here. The user must explicitly request generation.
    return {
      analysis: null,
      cached: false,
      generating: false
    }
  } catch (error) {
    console.error('Error fetching explanation:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to fetch explanation'
    })
  }
})
