import { getServerSession } from '../../utils/session'
import { prisma } from '../../utils/db'
import { nutritionRepository } from '../../utils/repositories/nutritionRepository'
import { getUserTimezone, getStartOfYearUTC, getUserLocalDate } from '../../utils/date'

defineRouteMeta({
  openAPI: {
    tags: ['Scores'],
    summary: 'Get nutrition trends',
    description: 'Returns nutrition scores and averages for a specified period.',
    inputSchema: [
      {
        name: 'days',
        in: 'query',
        schema: { type: 'integer', default: 14 }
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
                    avgOverall: { type: 'number' },
                    avgMacroBalance: { type: 'number' },
                    avgQuality: { type: 'number' },
                    avgAdherence: { type: 'number' },
                    avgHydration: { type: 'number' }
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
        avgOverall: 0,
        avgMacroBalance: 0,
        avgQuality: 0,
        avgAdherence: 0,
        avgHydration: 0
      }
    }
  }

  const timezone = user.timezone || 'UTC'
  // Nutrition days are calendar dates, stored as UTC midnight
  const today = getUserLocalDate(timezone)
  const startDate = new Date(today)

  if (query.days === 'YTD') {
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

  return {
    nutrition: nutritionWithScores,
    summary: {
      total: nutritionWithScores.length,
      avgOverall:
        nutritionWithScores.reduce((sum: number, n: any) => sum + (n.overallScore || 0), 0) /
          nutritionWithScores.length || 0,
      avgMacroBalance:
        nutritionWithScores.reduce((sum: number, n: any) => sum + (n.macroBalanceScore || 0), 0) /
          nutritionWithScores.length || 0,
      avgQuality:
        nutritionWithScores.reduce((sum: number, n: any) => sum + (n.qualityScore || 0), 0) /
          nutritionWithScores.length || 0,
      avgAdherence:
        nutritionWithScores.reduce((sum: number, n: any) => sum + (n.adherenceScore || 0), 0) /
          nutritionWithScores.length || 0,
      avgHydration:
        nutritionWithScores.reduce((sum: number, n: any) => sum + (n.hydrationScore || 0), 0) /
          nutritionWithScores.length || 0
    }
  }
})
