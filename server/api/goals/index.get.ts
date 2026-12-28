import { requireAuth } from '../../utils/auth-guard'
import { resolveGoalCurrentValue } from '../../../shared/goal-current-value'
import { getUserTimezone } from '../../utils/date'
import { loadGoalWeek } from '../../utils/goal-live-values'
import { bodyMetricResolver } from '../../utils/services/bodyMetricResolver'

defineRouteMeta({
  // ... (omitting openAPI for brevity in replacement, but I must provide exact literal text)
  openAPI: {
    tags: ['Goals'],
    summary: 'List user goals',
    description: 'Returns all goals for the authenticated user.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                goals: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      type: { type: 'string' },
                      title: { type: 'string' },
                      description: { type: 'string', nullable: true },
                      metric: { type: 'string', nullable: true },
                      targetValue: { type: 'number', nullable: true },
                      currentValue: { type: 'number', nullable: true },
                      targetDate: { type: 'string', format: 'date-time', nullable: true },
                      status: { type: 'string' }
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
  const userAuth = await requireAuth(event, ['goal:read'])

  try {
    const user = await prisma.user.findUnique({
      where: { id: userAuth.id },
      select: {
        id: true,
        ftp: true,
        weight: true,
        weightUnits: true,
        weightSourceMode: true,
        dashboardSettings: true,
        goals: {
          orderBy: { createdAt: 'desc' },
          include: { events: { where: { userId: userAuth.id } } }
        }
      }
    })

    if (!user) {
      throw createError({
        statusCode: 404,
        statusMessage: 'User not found'
      })
    }

    const effectiveWeight = await bodyMetricResolver.resolveEffectiveWeight(user.id, {
      weight: user.weight,
      weightSourceMode: user.weightSourceMode,
      dashboardSettings: user.dashboardSettings,
      weightUnits: user.weightUnits
    })

    const liveValues = { weight: effectiveWeight.value, ftp: user.ftp }

    const week = await loadGoalWeek(user.id, user.goals, await getUserTimezone(user.id))

    // Weight, FTP and weekly goals follow what they measure
    const goals = user.goals.map((goal) => ({
      ...goal,
      currentValue: resolveGoalCurrentValue(goal, { ...liveValues, week })
    }))

    return {
      success: true,
      goals,
      // For the goal form. An app allowed to read goals may not be allowed to read the weight.
      ...(event.context?.authType === 'session' ? { liveValues } : {})
    }
  } catch (error: any) {
    if (error?.statusCode) throw error
    console.error('Error fetching goals:', error)
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to fetch goals'
    })
  }
})
