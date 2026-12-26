import { getServerSession } from '../../utils/session'
import { prisma } from '../../utils/db'
import { nutritionRepository } from '../../utils/repositories/nutritionRepository'
import { getUserTimezone, getStartOfYearUTC, getUserLocalDate } from '../../utils/date'
import { isAllTime } from '../../../shared/all-time'

defineRouteMeta({
  openAPI: {
    tags: ['Scores'],
    summary: 'Get nutrition trends',
    description: 'Returns nutrition scores and averages for a specified period.',
    inputSchema: [
      {
        name: 'days',
        in: 'query',
        description: "Number of days including today, 'YTD', or 'all' (also 3650).",
        schema: { type: ['integer', 'string'], default: 14 }
      },
      {
        name: 'sport',
        in: 'query',
        schema: { type: 'string' }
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
                nutrition: { type: 'array', items: { type: 'object' } },
                summary: {
                  type: 'object',
                  properties: {
                    total: { type: 'integer' },
                    avgOverall: { type: 'number', nullable: true },
                    avgMacroBalance: { type: 'number', nullable: true },
                    avgQuality: { type: 'number', nullable: true },
                    avgAdherence: { type: 'number', nullable: true },
                    avgHydration: { type: 'number', nullable: true }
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

  const query = getQuery(event)
  const sport = query.sport === 'all' ? undefined : (query.sport as string)

  const user = await prisma.user.findUnique({
    where: { email: session.user.email },
    select: {
      id: true,
      timezone: true,
      nutritionTrackingEnabled: true
    }
  })

  if (!user) {
    throw createError({
      statusCode: 404,
      message: 'User not found'
    })
  }

  if (user.nutritionTrackingEnabled === false) {
    return {
      nutrition: [],
      summary: {
        total: 0,
        avgOverall: null,
        avgMacroBalance: null,
        avgQuality: null,
        avgAdherence: null,
        avgHydration: null
      }
    }
  }

  const timezone = user.timezone || 'UTC'
  // Nutrition days are calendar dates, stored as UTC midnight
  const today = getUserLocalDate(timezone)
  const startDate = new Date(today)

  if (isAllTime(query.days)) {
    startDate.setTime(0)
  } else if (query.days === 'YTD') {
    startDate.setUTCMonth(0, 1)
  } else {
    const daysRequested = parseInt(query.days as string) || 14
    startDate.setUTCDate(startDate.getUTCDate() - (daysRequested - 1))
  }

  const nutritionWithScores = (await nutritionRepository.getForUser(user.id, {
    startDate,
    endDate: today,
    orderBy: { date: 'asc' },
    where: { overallScore: { not: null } },
    select: {
      id: true,
      date: true,
      calories: true,
      protein: true,
      carbs: true,
      fat: true,
      waterMl: true,
      overallScore: true,
      macroBalanceScore: true,
      qualityScore: true,
      adherenceScore: true,
      hydrationScore: true
    }
  })) as any[]

  // Not every scored day has every score
  const getAverage = (key: string) => {
    const scores = nutritionWithScores.map((n) => n[key]).filter((s) => typeof s === 'number')
    if (scores.length === 0) return null
    return scores.reduce((sum: number, score: number) => sum + score, 0) / scores.length
  }

  return {
    nutrition: nutritionWithScores,
    summary: {
      total: nutritionWithScores.length,
      avgOverall: getAverage('overallScore'),
      avgMacroBalance: getAverage('macroBalanceScore'),
      avgQuality: getAverage('qualityScore'),
      avgAdherence: getAverage('adherenceScore'),
      avgHydration: getAverage('hydrationScore')
    }
  }
})
