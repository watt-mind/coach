import { WORKOUT_LOAD_SELECT } from '../../../shared/training-load'
import { requireAuth } from '../../utils/auth-guard'
import { coveredDays } from '../../utils/report-period'

defineRouteMeta({
  openAPI: {
    tags: ['Reports'],
    summary: 'Get report detail',
    description: 'Returns the full details of a specific analysis report.',
    inputSchema: [
      {
        name: 'id',
        in: 'path',
        required: true,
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
                id: { type: 'string' },
                type: { type: 'string' },
                status: { type: 'string' },
                markdown: { type: 'string', nullable: true },
                analysisJson: { type: 'object', nullable: true },
                workouts: { type: 'array', items: { type: 'object' } },
                nutrition: { type: 'array', items: { type: 'object' } }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' },
      404: { description: 'Report not found' }
    }
  }
})

/**
 * Whether a record shown beside the report was changed after it was written. A sync touches
 * imported activities without changing them, so only the athlete's own entries and corrections
 * and merged recordings count.
 */
function haveRecordsChanged(
  report: {
    workouts?: {
      workout: {
        source: string
        isDuplicate: boolean
        manuallyEditedFields: string[]
        updatedAt: Date
      }
    }[]
    nutrition?: { nutrition: { updatedAt: Date } }[]
  },
  writtenAt: Date
) {
  return (
    Boolean(
      report.workouts?.some(
        ({ workout }) =>
          workout.isDuplicate ||
          (workout.updatedAt > writtenAt &&
            (workout.source === 'manual' ||
              workout.manuallyEditedFields?.some((field) => field !== 'plannedWorkoutId')))
      )
    ) || Boolean(report.nutrition?.some(({ nutrition }) => nutrition.updatedAt > writtenAt))
  )
}

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['profile:read'])

  const id = getRouterParam(event, 'id')

  if (!id) {
    throw createError({
      statusCode: 400,
      message: 'Report ID is required'
    })
  }

  const report = await prisma.report.findFirst({
    where: {
      id,
      userId: user.id
    },
    include: {
      template: true,
      workouts: {
        include: {
          workout: {
            select: {
              id: true,
              title: true,
              type: true,
              date: true,
              durationSec: true,
              averageWatts: true,
              ...WORKOUT_LOAD_SELECT,
              distanceMeters: true,
              source: true,
              isDuplicate: true,
              manuallyEditedFields: true,
              updatedAt: true
            }
          }
        },
        orderBy: {
          workout: {
            date: 'desc'
          }
        }
      },
      nutrition: {
        include: {
          nutrition: {
            select: {
              id: true,
              date: true,
              calories: true,
              protein: true,
              carbs: true,
              fat: true,
              fiber: true,
              caloriesGoal: true,
              proteinGoal: true,
              carbsGoal: true,
              fatGoal: true,
              updatedAt: true
            }
          }
        },
        orderBy: {
          nutrition: {
            date: 'desc'
          }
        }
      }
    }
  })

  if (!report) {
    throw createError({
      statusCode: 404,
      message: 'Report not found'
    })
  }

  // Find associated LLM usage
  const llmUsage = await prisma.llmUsage.findFirst({
    where: {
      entityId: report.id,
      entityType: 'Report',
      success: true
    },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      createdAt: true,
      feedback: true,
      feedbackText: true
    }
  })

  // Of somebody else's template only the name is shown
  const accessibleTemplate =
    report.template && !report.template.isSystem && report.template.userId !== user.id
      ? { name: report.template.name }
      : report.template

  return {
    ...report,
    recordsChanged: haveRecordsChanged(report, llmUsage?.createdAt ?? report.updatedAt),
    ...coveredDays(report.type, report.nutrition),
    template: accessibleTemplate,
    llmUsageId: llmUsage?.id,
    feedback: llmUsage?.feedback,
    feedbackText: llmUsage?.feedbackText
  }
})
