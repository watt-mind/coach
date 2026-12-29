import { knownIntake, LOGGED_FOOD_WHERE } from '../../shared/nutrition-intake'
import { reportActivityTypes } from '../../app/utils/activity-types'
import { prisma } from './db'
import { filterGoalsForContext } from './goal-context'
import { loadGoalWeek } from './goal-live-values'
import { resolveGoalCurrentValue } from '../../shared/goal-current-value'
import { workoutRepository } from './repositories/workoutRepository'
import { attachStreamsToWorkouts } from './repositories/workoutStreamRepository'
import { applyMeasurementCorrections } from './services/bodyMeasurementService'
import { wellnessRepository } from './repositories/wellnessRepository'
import { nutritionRepository } from './repositories/nutritionRepository'
import { sportSettingsRepository } from './repositories/sportSettingsRepository'
import {
  getUserTimezone,
  getStartOfDaysAgoUTC,
  getStartOfLocalDateUTC,
  getEndOfDayUTC,
  getUserLocalDate,
  formatDateUTC,
  formatUserDate,
  calculateAge
} from './date'
import { buildWorkoutSummary, buildMetricsSummary } from './gemini'
import { correctWorkoutLoads } from './training-stress'
import { describeGoalRaces, goalRaces } from './event-schedule'
import { formatPromptDistance } from './ai-prompt-format'
import { lapSplitsForAthlete } from './pacing'
import { getReadinessScale } from './readiness-scale'
import { bodyMetricResolver } from './services/bodyMetricResolver'

function describeZones(settings: any): string {
  let text = ''
  if (Array.isArray(settings?.hrZones) && settings.hrZones.length) {
    text += `Heart Rate Zones:\n${settings.hrZones.map((z: any) => `- ${z.name}: ${z.min}-${z.max} bpm`).join('\n')}\n`
  }
  if (Array.isArray(settings?.powerZones) && settings.powerZones.length) {
    text += `Power Zones:\n${settings.powerZones.map((z: any) => `- ${z.name}: ${z.min}-${z.max} W`).join('\n')}\n`
  }
  return text
}

/**
 * Fetches data for a report based on the template input configuration. Its periods end on the day
 * of `requestedAt`, however late the job runs, and in the time zone of the request, when it is known.
 * Returns a context object that can be used to render prompts.
 */
export async function fetchReportContext(
  userId: string,
  inputConfig: any,
  requestedAt: Date = new Date(),
  requestTimezone?: string
) {
  const timezone = requestTimezone ?? (await getUserTimezone(userId))
  const context: any = {
    timezone,
    user: await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        nickname: true,
        ftp: true,
        weight: true,
        maxHr: true,
        aiPersona: true,
        aiModelPreference: true,
        dob: true,
        sex: true,
        language: true,
        nutritionTrackingEnabled: true,
        distanceUnits: true,
        temperatureUnits: true
      }
    })
  }

  // Calculate specific user fields
  if (context.user) {
    context.user.weight = (await bodyMetricResolver.resolveEffectiveWeight(userId)).value
    if (context.user.ftp && context.user.weight) {
      context.user.wKg = (context.user.ftp / context.user.weight).toFixed(2)
    } else {
      context.user.wKg = 'Unknown'
    }
    context.user.age = calculateAge(context.user.dob, timezone)
    context.persona = context.user.aiPersona || 'Supportive'
  }

  context.current_date = formatUserDate(requestedAt, timezone, 'yyyy-MM-dd')
  context.current_day_of_week = formatUserDate(requestedAt, timezone, 'EEEE')

  // What the report covers, as far as the sources say: fixed ranges and the records found
  const covered: Date[] = []
  const workoutTypes = new Set<string>()
  const today = getUserLocalDate(timezone, requestedAt)

  // Iterate through sources and fetch data
  if (inputConfig.sources && Array.isArray(inputConfig.sources)) {
    for (const source of inputConfig.sources) {
      let data: any
      const key = source.key || 'data'

      // Determine date range if specified
      let startDate: Date | undefined
      let startDay: Date | undefined
      const endDate: Date = getEndOfDayUTC(timezone, requestedAt)

      if (source.range) {
        if (source.range.type === 'days') {
          // Today is one of the days.
          startDate = getStartOfDaysAgoUTC(timezone, source.range.value - 1, requestedAt)
          // Wellness and nutrition are stored per calendar day, not by timestamp
          startDay = getUserLocalDate(timezone, startDate)
          covered.push(startDate, requestedAt)
        }
      }

      switch (source.entity) {
        case 'workout': {
          // Filtered in the query, so that the limit counts only matching workouts
          const types = [source.filter?.type ?? []].flat()
          data = await workoutRepository.getForUser(userId, {
            startDate,
            endDate,
            where: types.length ? { type: { in: types.flatMap(reportActivityTypes) } } : undefined,
            limit: source.limit,
            orderBy: source.orderBy || { date: 'desc' },
            includeDuplicates: false
          })
          // Deliberately left at the default (full-column) fetch: the
          // downstream buildWorkoutSummary()/buildWorkoutAnalysisFactsV2()
          // pipeline reads most stream fields (heartrate, watts, cadence,
          // velocity, latlng, altitude, grade, temp, torque,
          // leftRightBalance, hrv, respiration, targetPower, zone times),
          // and report templates are user-editable DB content that could in
          // principle reference any field on the raw workout data passed
          // into the prompt context -- so trimming columns here isn't safe
          // to do with confidence. The CW-224 slow-query fix still applies
          // via findManyByWorkoutIds' internal chunking of large IN(...)
          // clauses.
          data = (await attachStreamsToWorkouts(data)).map((workout: any) =>
            workout.streams
              ? {
                  ...workout,
                  streams: {
                    ...workout.streams,
                    lapSplits: lapSplitsForAthlete(
                      workout.streams,
                      context.user?.distanceUnits,
                      workout.type
                    )
                  }
                }
              : workout
          )

          if (!startDate) covered.push(...data.map((w: any) => w.date))
          for (const { type } of data) if (type) workoutTypes.add(type)
          context[key] = data
          context[`${key}_summary`] = buildWorkoutSummary(
            await correctWorkoutLoads(userId, data),
            timezone,
            context.user?.distanceUnits,
            context.user?.temperatureUnits
          )
          break
        }

        case 'wellness':
          data = await applyMeasurementCorrections(
            userId,
            await wellnessRepository.getForUser(userId, {
              startDate: startDay,
              endDate: today,
              orderBy: source.orderBy || { date: 'asc' }
            })
          )
          context[key] = data
          context[`${key}_summary`] = buildMetricsSummary(
            data,
            timezone,
            await getReadinessScale(userId)
          )
          break

        case 'nutrition':
          // Only fetch nutrition data if enabled
          if (context.user?.nutritionTrackingEnabled) {
            data = await nutritionRepository.getForUser(userId, {
              startDate: startDay,
              endDate: today,
              // Before the limit, or days that only hold planned targets would use it up
              where: LOGGED_FOOD_WHERE,
              limit: source.limit,
              orderBy: source.orderBy || { date: 'desc' }
            })

            if (!startDay) {
              covered.push(
                ...data.map((n: any) =>
                  getStartOfLocalDateUTC(timezone, n.date.toISOString().slice(0, 10))
                )
              )
            }

            context[key] = data
            context[`${key}_summary`] = buildNutritionSummary(data)
          } else {
            // If disabled, provide empty/placeholder values
            context[key] = []
            context[`${key}_summary`] =
              'Nutrition tracking is disabled. No nutrition data to display.'
          }
          break

        case 'sport_settings': {
          // Without a sport of its own, the source follows the workouts of the report
          const types: string[] = source.activityType
            ? [source.activityType]
            : workoutTypes.size
              ? [...workoutTypes]
              : ['Ride']
          const profiles = new Map<string, { settings: any; types: string[] }>()
          for (const type of types) {
            const settings = await sportSettingsRepository.getForActivityType(userId, type)
            if (!settings) continue
            const profile = profiles.get(settings.id)
            if (profile) profile.types.push(type)
            else profiles.set(settings.id, { settings, types: [type] })
          }
          const found = [...profiles.values()]
          context[key] = found[0]?.settings ?? null
          context[`${key}_context`] = found
            .map(({ settings, types }) => {
              const zones = describeZones(settings)
              return zones && found.length > 1 ? `${types.join(', ')}:\n${zones}` : zones
            })
            .filter(Boolean)
            .join('\n')
          // The name that stored templates use, whatever the key of the source
          context.sport_settings_context ??= context[`${key}_context`]
          break
        }

        case 'goal': {
          const goals = await prisma.goal.findMany({
            where: {
              userId,
              ...(source.filter || {})
            },
            include: { events: goalRaces(userId) }
          })
          const week = await loadGoalWeek(userId, goals, timezone, requestedAt)
          // An active goal whose day has passed is not a current one, and weight, FTP and
          // weekly goals follow what they measure.
          data = (
            source.filter?.status === 'ACTIVE'
              ? filterGoalsForContext(goals, timezone, requestedAt)
              : goals
          ).map((goal) => ({
            ...goal,
            currentValue: resolveGoalCurrentValue(goal, { ...context.user, week })
          }))
          context[key] = data

          // Build goals context string
          context[`${key}_context`] =
            data.length > 0
              ? `CURRENT GOALS (for context):\n${data.map((g: any) => `- [${g.priority}] ${g.title} (${g.type})${describeGoalRaces(g, ' | ', timezone)}`).join('\n')}`
              : ''
          break
        }
      }
    }
  }

  if (covered.length) {
    const times = covered.map((date) => date.getTime())
    context.dateRange = { start: new Date(Math.min(...times)), end: new Date(Math.max(...times)) }
  }

  return context
}

/**
 * Build a summary of nutrition data for the prompt
 */
export function buildNutritionSummary(nutritionDays: any[]) {
  return nutritionDays
    .map((day, idx) => {
      const dayNum = nutritionDays.length - idx
      const dateStr = formatDateUTC(day.date, 'EEE, MMM d')

      return `Day ${dayNum} (${dateStr}):
- Calories: ${day.calories || 'N/A'}${day.caloriesGoal ? ` / ${day.caloriesGoal} goal` : ''} (${day.caloriesGoal && day.calories ? Math.round((day.calories / day.caloriesGoal) * 100) + '%' : 'N/A'})
- Protein: ${knownIntake(day, 'protein') ?? 'N/A'}g${day.proteinGoal ? ` / ${day.proteinGoal}g goal` : ''} (${day.proteinGoal && knownIntake(day, 'protein') !== null ? Math.round((day.protein / day.proteinGoal) * 100) + '%' : 'N/A'})
- Carbs: ${knownIntake(day, 'carbs') ?? 'N/A'}g${day.carbsGoal ? ` / ${day.carbsGoal}g goal` : ''}
- Fat: ${knownIntake(day, 'fat') ?? 'N/A'}g${day.fatGoal ? ` / ${day.fatGoal}g goal` : ''}
- Fiber: ${day.fiber || 'N/A'}g
- Water: ${day.waterMl ? `${day.waterMl}ml` : 'Not tracked'}`
    })
    .join('\n\n')
}
/**
 * Renders a prompt template by injecting values from the context.
 * Supports simple {{variable}} and {{object.property}} syntax.
 */
export function renderPrompt(template: string, context: any): string {
  if (!template) return ''

  return template.replace(/\{\{(.+?)\}\}/g, (match, path) => {
    const parts = path.trim().split('.')
    let val = context
    for (const part of parts) {
      if (val === null || val === undefined) break
      val = val[part]
    }
    return val !== undefined && val !== null ? String(val) : ''
  })
}

/**
 * Standard markdown converter for structured analysis
 */
export function convertStructuredToMarkdown(analysis: any, distanceUnits?: string | null): string {
  let markdown = `# ${analysis.title}\n\n`
  if (analysis.date) markdown += `**Period**: ${analysis.date}\n\n`
  markdown += `## Quick Take\n\n${analysis.executive_summary}\n\n`

  if (analysis.sections && analysis.sections.length > 0) {
    markdown += `## Detailed Analysis\n\n`
    for (const section of analysis.sections) {
      markdown += `### ${section.title}\n\n`
      if (section.status_label) markdown += `**Status**: ${section.status_label}\n\n`
      if (section.analysis_points && section.analysis_points.length > 0) {
        for (const point of section.analysis_points) {
          markdown += `- ${point}\n`
        }
        markdown += '\n'
      }
    }
  }

  if (analysis.recommendations && analysis.recommendations.length > 0) {
    markdown += `## Recommendations\n\n`
    for (const rec of analysis.recommendations) {
      const priorityStr = rec.priority ? ` (${rec.priority} priority)` : ''
      markdown += `### ${rec.title}${priorityStr}\n\n`
      markdown += `${rec.description}\n\n`
    }
  }

  if (analysis.metrics_summary) {
    markdown += `## Metrics Summary\n\n`
    const metrics = analysis.metrics_summary
    if (metrics.total_duration_minutes)
      markdown += `- **Total Duration**: ${Math.round(metrics.total_duration_minutes)} minutes\n`
    if (metrics.total_tss) markdown += `- **Total TSS**: ${Math.round(metrics.total_tss)}\n`
    if (metrics.avg_power) markdown += `- **Average Power**: ${Math.round(metrics.avg_power)}W\n`
    if (metrics.avg_heart_rate)
      markdown += `- **Average HR**: ${Math.round(metrics.avg_heart_rate)} bpm\n`
    if (metrics.total_distance_km)
      markdown += `- **Total Distance**: ${formatPromptDistance(metrics.total_distance_km * 1000, distanceUnits)}\n`
  }

  return markdown
}
