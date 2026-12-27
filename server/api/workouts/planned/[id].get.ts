import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import { sportSettingsRepository } from '../../../utils/repositories/sportSettingsRepository'
import { indoorFtpFor, withIndoorFtp } from '../../../../shared/indoor-ftp'
import { assessWorkoutSettingsStaleness } from '../../../../shared/workout-settings-staleness'
import { hasActiveStructureGenerationRun } from '../../../utils/structure-generation-run'
import { hasRenderableStructure } from '../../../utils/structured-workout-persistence'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({ statusCode: 400, message: 'Workout ID is required' })
  }

  const [user, workout] = await Promise.all([
    prisma.user.findUnique({
      where: { id: session.user.id },
      select: { id: true, ftp: true }
    }),
    prisma.plannedWorkout.findUnique({
      where: { id },
      omit: {
        rawJson: true
      },
      include: {
        completedWorkouts: {
          where: { isDuplicate: false },
          select: {
            id: true,
            title: true,
            date: true,
            durationSec: true,
            tss: true,
            averageWatts: true,
            normalizedPower: true,
            averageHr: true,
            type: true
          }
        },
        trainingWeek: {
          select: {
            id: true,
            weekNumber: true,
            startDate: true,
            endDate: true,
            focus: true,
            focusKey: true,
            focusLabel: true,
            block: {
              select: {
                id: true,
                name: true,
                type: true,
                primaryFocus: true,
                plan: {
                  select: {
                    id: true,
                    goal: {
                      select: {
                        id: true,
                        title: true
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    })
  ])

  if (!user) {
    throw createError({ statusCode: 404, message: 'User not found' })
  }

  if (!workout) {
    throw createError({ statusCode: 404, message: 'Planned workout not found' })
  }

  // Verify ownership
  if (workout.userId !== user.id) {
    throw createError({ statusCode: 403, message: 'Access denied' })
  }

  const [llmUsage, sportSettings, structureGenerationInFlight] = await Promise.all([
    prisma.llmUsage.findFirst({
      where: {
        entityId: id,
        entityType: 'PlannedWorkout',
        success: true
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        feedback: true,
        feedbackText: true
      }
    }),
    sportSettingsRepository.getForActivityType(user.id, workout.type || ''),
    hasActiveStructureGenerationRun(id)
  ])
  const settingsStaleness = assessWorkoutSettingsStaleness({
    workoutType: workout.type,
    lastGenerationSettingsSnapshot: workout.lastGenerationSettingsSnapshot,
    createdFromSettingsSnapshot: workout.createdFromSettingsSnapshot,
    liveSportSettings: sportSettings,
    liveUserFtp: user.ftp
  })

  return {
    workout,
    userFtp: indoorFtpFor(workout.type, sportSettings) ?? user.ftp,
    llmUsageId: llmUsage?.id,
    initialFeedback: llmUsage?.feedback,
    initialFeedbackText: llmUsage?.feedbackText,
    sportSettings: withIndoorFtp(sportSettings, workout.type, user.ftp),
    settingsStaleness,
    structureGenerationInFlight,
    hasRenderableStructure: hasRenderableStructure(workout.structuredWorkout)
  }
})
