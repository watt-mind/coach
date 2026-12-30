import { formatSleepQuality } from '../../../shared/sleep-quality'
import { recordedSleepHours } from '../../utils/wellness-edits'
import { getEffectiveTss, getStressScoreUnit } from '../../../shared/training-load'
import { requireAuth } from '../../utils/auth-guard'
import { getWorkoutIcon } from '../../utils/activity-types'
import { getEndOfDayUTC, getStartOfLocalDateUTC } from '../../utils/date'
import { normalizeStressScore } from '../../utils/wellness'

defineRouteMeta({
  openAPI: {
    tags: ['Activity'],
    summary: 'Get recent activity',
    description: 'Returns a combined timeline of recent workouts, nutrition, and wellness data.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                count: { type: 'integer' },
                items: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      type: { type: 'string', enum: ['workout', 'nutrition', 'wellness'] },
                      date: { type: 'string', format: 'date-time' },
                      icon: { type: 'string' },
                      color: { type: 'string' },
                      title: { type: 'string' },
                      description: { type: 'string' },
                      link: { type: 'string', nullable: true }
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
  const userAuth = await requireAuth(event, ['workout:read'])
  const userId = userAuth.id

  const hasUserFields =
    userAuth.timezone !== undefined || userAuth.nutritionTrackingEnabled !== undefined
  const user = hasUserFields
    ? userAuth
    : await prisma.user.findUnique({
        where: { id: userId },
        select: {
          timezone: true,
          nutritionTrackingEnabled: true
        }
      })
  const timezone = user?.timezone ?? 'UTC'
  const nutritionEnabled = user?.nutritionTrackingEnabled ?? true

  const todayLocal = getUserLocalDate(timezone)
  const calendarStart = new Date(todayLocal)
  calendarStart.setUTCDate(calendarStart.getUTCDate() - 5)

  try {
    const [workouts, nutrition, wellness] = await Promise.all([
      workoutRepository.getForUser(userId, {
        startDate: getStartOfLocalDateUTC(timezone, calendarStart.toISOString().slice(0, 10)),
        // A workout entered without a time sits at noon of its day, also before noon.
        endDate: getEndOfDayUTC(timezone),
        limit: 10,
        orderBy: { date: 'desc' },
        select: {
          id: true,
          date: true,
          durationSec: true,
          tss: true,
          manuallyEditedFields: true,
          tssEstimate: true,
          trainingLoad: true,
          hrLoad: true,
          trimp: true,
          averageWatts: true,
          averageHr: true,
          type: true,
          source: true,
          deviceName: true,
          title: true,
          oauthApp: {
            select: {
              sourceName: true,
              name: true
            }
          }
        }
      }),
      nutritionEnabled
        ? nutritionRepository.getForUser(userId, {
            startDate: calendarStart,
            endDate: todayLocal,
            limit: 10,
            orderBy: { date: 'desc' },
            select: {
              id: true,
              date: true,
              calories: true,
              protein: true,
              carbs: true,
              fat: true
            }
          })
        : Promise.resolve([]),
      wellnessRepository.getForUser(userId, {
        startDate: calendarStart,
        endDate: todayLocal,
        limit: 10,
        orderBy: { date: 'desc' },
        select: {
          id: true,
          date: true,
          hrv: true,
          restingHr: true,
          sleepQuality: true,
          sleepHours: true,
          sleepSecs: true,
          stress: true,
          fatigue: true,
          mood: true,
          recoveryScore: true,
          lastSource: true,
          history: true
        }
      })
    ])

    // Format timeline items
    const timelineItems: any[] = []

    // Add workouts
    workouts.forEach((workout) => {
      const durationMin = Math.round(workout.durationSec / 60)
      const description = []
      const details = []

      if (durationMin > 0) {
        description.push(`${durationMin} min`)
        details.push({
          label: 'Duration',
          value: `${durationMin}m`,
          icon: 'i-ph-clock-bold',
          color: 'text-gray-500 dark:text-gray-400'
        })
      }
      const load = getEffectiveTss(workout)
      if (load != null) {
        description.push(`${Math.round(load)} ${getStressScoreUnit(workout)}`)
        details.push({
          label: getStressScoreUnit(workout),
          value: `${Math.round(load)}`,
          icon: 'i-ph-lightning-bold',
          color: 'text-yellow-500'
        })
      }
      if (workout.averageWatts && workout.averageWatts > 0) {
        description.push(`${Math.round(workout.averageWatts)}W avg`)
        details.push({
          label: 'Avg Power',
          value: `${Math.round(workout.averageWatts)}W`,
          icon: 'i-ph-lightning-bold',
          color: 'text-primary-500'
        })
      }
      if (workout.averageHr && workout.averageHr > 0) {
        description.push(`${Math.round(workout.averageHr)} bpm`)
        details.push({
          label: 'Avg HR',
          value: `${Math.round(workout.averageHr)} bpm`,
          icon: 'i-ph-heartbeat-bold',
          color: 'text-rose-500'
        })
      }

      timelineItems.push({
        id: `workout-${workout.id}`,
        type: 'workout',
        activityType: workout.type,
        source: workout.source,
        sourceName:
          workout.source === 'fit_file' && (workout as any).oauthApp?.sourceName
            ? (workout as any).oauthApp.sourceName
            : workout.source === 'fit_file' && (workout as any).oauthApp?.name
              ? (workout as any).oauthApp.name
              : workout.source === 'intervals'
                ? 'Intervals.icu'
                : workout.source === 'strava'
                  ? 'Strava'
                  : workout.source,
        deviceName: workout.deviceName,
        date: workout.date,
        icon: getWorkoutIcon(workout.type || ''),
        color: 'primary',
        title: workout.title || 'Workout',
        description: description.join(' • '),
        details,
        link: `/workouts/${workout.id}`
      })
    })

    // Add nutrition entries (group by day)
    const nutritionByDay = new Map<string, typeof nutrition>()
    nutrition.forEach((entry) => {
      const dateKey = entry.date.toISOString().split('T')[0]
      if (dateKey) {
        if (!nutritionByDay.has(dateKey)) {
          nutritionByDay.set(dateKey, [])
        }
        nutritionByDay.get(dateKey)!.push(entry)
      }
    })

    nutritionByDay.forEach((entries, dateKey) => {
      const totalCalories = entries.reduce((sum, e) => sum + (e.calories || 0), 0)
      const totalProtein = entries.reduce((sum, e) => sum + (e.protein || 0), 0)
      const totalCarbs = entries.reduce((sum, e) => sum + (e.carbs || 0), 0)
      const totalFat = entries.reduce((sum, e) => sum + (e.fat || 0), 0)

      const description = []
      const details = []

      if (totalCalories > 0) {
        description.push(`${Math.round(totalCalories)} kcal`)
        details.push({
          label: 'Calories',
          value: `${Math.round(totalCalories)}`,
          icon: 'i-ph-fire-bold',
          color: 'text-orange-500'
        })
      }
      if (totalProtein > 0) {
        description.push(`${Math.round(totalProtein)}g protein`)
        details.push({
          label: 'Protein',
          value: `${Math.round(totalProtein)}g`,
          icon: 'i-ph-egg-bold',
          color: 'text-blue-500'
        })
      }
      if (totalCarbs > 0) {
        description.push(`${Math.round(totalCarbs)}g carbs`)
        details.push({
          label: 'Carbs',
          value: `${Math.round(totalCarbs)}g`,
          icon: 'i-ph-bread-bold',
          color: 'text-yellow-500'
        })
      }
      if (totalFat > 0) {
        details.push({
          label: 'Fat',
          value: `${Math.round(totalFat)}g`,
          icon: 'i-ph-drop-bold',
          color: 'text-green-500'
        })
      }

      // Use the first entry's date for the timeline
      const firstEntry = entries[0]
      if (firstEntry && description.length > 0) {
        timelineItems.push({
          id: `nutrition-${dateKey}`,
          type: 'nutrition',
          activityType: 'Nutrition',
          source: 'yazio',
          sourceName: 'Yazio',
          date: firstEntry.date,
          icon: 'i-ph-fork-knife-bold',
          color: 'green',
          title: 'Nutrition',
          description: description.join(' • '),
          details,
          link: `/nutrition/${firstEntry.id}`
        })
      }
    })

    // Add wellness entries
    wellness.forEach((entry) => {
      const description = []
      const details = []

      if (entry.hrv && entry.hrv > 0) {
        description.push(`HRV ${Math.round(entry.hrv)} ms`)
        details.push({
          label: 'HRV',
          value: `${Math.round(entry.hrv)} ms`,
          icon: 'i-ph-heartbeat-bold',
          color: 'text-indigo-500'
        })
      }
      if (entry.restingHr && entry.restingHr > 0) {
        description.push(`RHR ${Math.round(entry.restingHr)} bpm`)
        details.push({
          label: 'RHR',
          value: `${Math.round(entry.restingHr)} bpm`,
          icon: 'i-ph-heartbeat-bold',
          color: 'text-rose-500'
        })
      }
      if (entry.sleepQuality) {
        description.push(`Sleep: ${formatSleepQuality(entry.sleepQuality)}`)
      }
      const hours = recordedSleepHours(entry)
      if (hours != null) {
        details.push({
          label: 'Sleep',
          value: `${hours.toFixed(1)}h`,
          icon: 'i-ph-moon-bold',
          color: 'text-purple-500'
        })
      }
      if (entry.stress) {
        const stress = normalizeStressScore(entry.stress)
        description.push(`Stress: ${stress}/10`)
        details.push({
          label: 'Stress',
          value: `${stress}/10`,
          icon: 'i-ph-scales-bold',
          color: 'text-orange-500'
        })
      }
      if (entry.fatigue != null) {
        description.push(`Fatigue: ${entry.fatigue}/10`)
        details.push({
          label: 'Fatigue',
          value: `${entry.fatigue}/10`,
          icon: 'i-ph-battery-full-bold',
          color: 'text-amber-500'
        })
      }
      if (entry.mood != null) {
        details.push({
          label: 'Mood',
          value: `${entry.mood}/10`,
          icon: 'i-ph-smiley-bold',
          color: 'text-sky-500'
        })
      }
      if (entry.recoveryScore) {
        details.push({
          label: 'Recovery',
          value: `${entry.recoveryScore}%`,
          icon: 'i-ph-car-battery-bold',
          color: 'text-green-500'
        })
      }

      if (description.length > 0 || details.length > 0) {
        timelineItems.push({
          id: `wellness-${entry.id}`,
          type: 'wellness',
          activityType: 'Wellness',
          source: entry.lastSource,
          sourceName: 'Health',
          date: entry.date,
          icon: 'i-ph-heartbeat-bold',
          color: 'red',
          title: 'Wellness Check',
          description: description.join(' • '),
          details,
          link: `/fitness/${entry.id}`
        })
      }
    })

    // Sort all items by date (most recent first)
    timelineItems.sort((a, b) => {
      return new Date(b.date).getTime() - new Date(a.date).getTime()
    })

    return {
      success: true,
      count: timelineItems.length,
      items: timelineItems
    }
  } catch (error) {
    console.error('Error fetching recent activity:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to fetch recent activity'
    })
  }
})
