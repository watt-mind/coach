import { recordedSleepHours } from '../wellness-edits'
import { journeyEventKind } from '../../../shared/journey-events'
import { isAnalysisOutdated } from '../../../shared/analysis-status'
import { getPreferredAthleteName } from '../athlete-identity'
import {
  getEffectiveTss,
  getStressScoreUnit,
  WORKOUT_LOAD_SELECT
} from '../../../shared/training-load'
import {
  describeGoalRaces,
  describeRace,
  goalContextText,
  goalRaces,
  notEndedEventWhere,
  RACE_SELECT
} from '../event-schedule'
import { HEALTH_SAFETY_RULES } from '../coach-safety'
import { nutritionSettingsRepository } from '../repositories/nutritionSettingsRepository'
import { prisma } from '../db'
import { readCurrentPlan } from '../plans/live-week'
import { describePlanOfDay } from '../plans/plan-of-day'
import { sportSettingsRepository } from '../repositories/sportSettingsRepository'
import {
  getUserLocalDate,
  formatStoredDay,
  formatUserDate,
  formatDateUTC,
  daysUntilStoredDay,
  getEndOfDayUTC,
  getEndOfLocalDateUTC,
  getStartOfDaysAgoUTC,
  calculateAge
} from '../date'
import { workoutRepository } from '../repositories/workoutRepository'
import { nutritionRepository } from '../repositories/nutritionRepository'
import { wellnessRepository } from '../repositories/wellnessRepository'
import { generateTrainingContext, formatTrainingContextForPrompt } from '../training-metrics'
import {
  getCanonicalWellnessStress,
  getFatigueLabel,
  getInjuryLabel,
  getMoodLabel,
  getSorenessLabel,
  getStressLabel
} from '../../utils/wellness'
import { filterGoalsForContext } from '../goal-context'
import { raceTypesOfGoal } from '../../../shared/race-types'
import { describeGoalProgress, describeGoalTarget } from '../goal-target'
import { usesExactProviderLoads } from '../period-loads'
import { loadGoalWeek } from '../goal-live-values'
import { sortGoalsByPriority } from '../goal-priority'
import { getUserAiSettings } from '../ai-user-settings'
import { getLastBegunDay } from '../planned-workout-completion'
import { NOT_NOTE_WHERE } from '../planned-sessions'
import { formatPromptDistance, formatPromptHeight, formatPromptWeight } from '../ai-prompt-format'
import { getCalendarNoteDisplayEndDate } from '../calendar-notes'
import { formatReadiness } from '../../../shared/readiness'
import { bodyMetricResolver } from './bodyMetricResolver'

type BuildAthleteContextOptions = {
  includeDomainToolInstructions?: boolean
}

export async function buildAthleteContext(
  userId: string,
  options: BuildAthleteContextOptions = {}
): Promise<{
  context: string
  userProfile: any
  systemInstruction: string
  history: any[]
  aiSettings?: any
}> {
  const includeDomainToolInstructions = options.includeDomainToolInstructions !== false
  // 1. Fetch User Profile, Goals, Sport Settings, AI Settings, Intervals Settings, and Availability in parallel
  const [
    userProfile,
    activeGoals,
    sportSettings,
    aiSettings,
    intervalsIntegration,
    trainingAvailability
  ] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        name: true,
        nickname: true,
        ftp: true,
        maxHr: true,
        weight: true,
        dob: true,
        restingHr: true,
        sex: true,
        city: true,
        state: true,
        country: true,
        timezone: true,
        language: true,
        uiLanguage: true,
        weightUnits: true,
        height: true,
        heightUnits: true,
        distanceUnits: true,
        temperatureUnits: true,
        form: true,
        visibility: true,
        aiPersona: true,
        aiModelPreference: true,
        aiAutoAnalyzeWorkouts: true,
        aiAutoAnalyzeNutrition: true,
        aiContext: true,
        nutritionTrackingEnabled: true,
        currentFitnessScore: true,
        recoveryCapacityScore: true,
        nutritionComplianceScore: true,
        trainingConsistencyScore: true,
        currentFitnessExplanation: true,
        recoveryCapacityExplanation: true,
        nutritionComplianceExplanation: true,
        trainingConsistencyExplanation: true,
        profileLastUpdated: true,
        dashboardSettings: true
      }
    }),
    prisma.goal.findMany({
      where: {
        userId,
        status: 'ACTIVE'
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        type: true,
        title: true,
        description: true,
        metric: true,
        currentValue: true,
        targetValue: true,
        startValue: true,
        targetDate: true,
        eventDate: true,
        eventType: true,
        priority: true,
        aiContext: true,
        createdAt: true,
        events: goalRaces(userId)
      }
    }),
    sportSettingsRepository.getByUserId(userId),
    getUserAiSettings(userId),
    prisma.integration.findUnique({
      where: {
        userId_provider: {
          userId,
          provider: 'intervals'
        }
      },
      select: { settings: true }
    }),
    prisma.trainingAvailability.findMany({
      where: { userId },
      orderBy: { dayOfWeek: 'asc' }
    })
  ])

  const intervalsSettings = intervalsIntegration?.settings as any
  const readinessScale = intervalsSettings?.readinessScale || 'STANDARD'
  const sleepScoreScale = intervalsSettings?.sleepScoreScale || 'STANDARD'

  // Get user timezone and date windows before firing Phase 2 in parallel
  const userTimezone = userProfile?.timezone || 'UTC'
  const nutritionTrackingEnabled = userProfile?.nutritionTrackingEnabled !== false
  const todayDate = getUserLocalDate(userTimezone)
  const lastBegunDay = getLastBegunDay(userTimezone)
  const currentGoals = filterGoalsForContext(
    sortGoalsByPriority(activeGoals),
    userTimezone,
    todayDate
  )

  // Today is one of the seven days. Workouts are instants, so they start at local midnight;
  // nutrition and wellness are stored per calendar day.
  const firstRecentDay = new Date(todayDate)
  firstRecentDay.setUTCDate(firstRecentDay.getUTCDate() - 6)

  const firstBaselineDay = new Date(todayDate)
  firstBaselineDay.setUTCDate(todayDate.getUTCDate() - 29)

  // The context events cover the last 14 days.
  const firstContextDay = new Date(todayDate)
  firstContextDay.setUTCDate(todayDate.getUTCDate() - 13)
  const fourteenDaysStart = getStartOfDaysAgoUTC(userTimezone, 13)

  const fourteenDaysAhead = new Date(todayDate)
  fourteenDaysAhead.setUTCDate(fourteenDaysAhead.getUTCDate() + 14)

  // 2. Fetch all date-dependent context queries in parallel
  const [
    recentReadiness,
    recentWorkouts,
    recentNutrition,
    recentWellness,
    storedNotes,
    journeyEvents,
    plannedWorkouts,
    lastPlannedWorkout,
    planState,
    trainingContext,
    upcomingEvents,
    nutritionSettings
  ] = await Promise.all([
    readinessScale === 'HRV4TRAINING'
      ? wellnessRepository.getRawReadiness(userId, firstBaselineDay, todayDate)
      : Promise.resolve(null),
    workoutRepository.getForUser(userId, {
      startDate: getStartOfDaysAgoUTC(userTimezone, 6),
      endDate: getEndOfLocalDateUTC(userTimezone, formatDateUTC(lastBegunDay)),
      orderBy: { date: 'desc' },
      select: {
        id: true,
        date: true,
        title: true,
        type: true,
        durationSec: true,
        distanceMeters: true,
        averageWatts: true,
        normalizedPower: true,
        averageHr: true,
        ...WORKOUT_LOAD_SELECT,
        source: true,
        manuallyEditedFields: true,
        tssEstimate: true,
        intensity: true,
        rpe: true,
        feel: true,
        description: true,
        overallScore: true,
        aiAnalysisStatus: true,
        aiAnalysisJson: true
      }
    }),
    nutritionTrackingEnabled
      ? nutritionRepository.getForUser(userId, {
          startDate: firstRecentDay,
          endDate: lastBegunDay,
          orderBy: { date: 'desc' },
          select: {
            id: true,
            date: true,
            waterMl: true,
            calories: true,
            protein: true,
            carbs: true,
            fat: true,
            fiber: true,
            sugar: true,
            aiAnalysisJson: true
          }
        })
      : Promise.resolve([]),
    wellnessRepository.getForUser(userId, {
      startDate: firstRecentDay,
      orderBy: { date: 'desc' },
      select: {
        id: true,
        date: true,
        recoveryScore: true,
        hrv: true,
        restingHr: true,
        sleepHours: true,
        sleepSecs: true,
        sleepScore: true,
        readiness: true,
        lastSource: true,
        history: true,
        rawJson: true,
        fatigue: true,
        soreness: true,
        stress: true,
        mood: true,
        injury: true,
        tags: true,
        comments: true
      }
    }),
    prisma.calendarNote.findMany({
      where: {
        userId,
        OR: [{ startDate: { gte: firstContextDay } }, { endDate: { gte: firstContextDay } }]
      },
      orderBy: { startDate: 'desc' },
      select: {
        id: true,
        startDate: true,
        endDate: true,
        title: true,
        description: true,
        category: true,
        source: true,
        rawJson: true
      }
    }),
    prisma.athleteJourneyEvent.findMany({
      where: {
        userId,
        timestamp: { gte: fourteenDaysStart }
      },
      orderBy: { timestamp: 'desc' },
      select: {
        id: true,
        timestamp: true,
        eventType: true,
        category: true,
        description: true,
        severity: true
      }
    }),
    prisma.plannedWorkout.findMany({
      where: {
        userId,
        date: {
          gte: todayDate,
          lte: fourteenDaysAhead
        },
        completed: false,
        completionStatus: { not: 'SKIPPED' },
        ...NOT_NOTE_WHERE
      },
      orderBy: { date: 'asc' },
      take: 21,
      select: {
        id: true,
        date: true,
        startTime: true,
        title: true,
        description: true,
        type: true,
        durationSec: true,
        tss: true,
        syncStatus: true
      }
    }),
    prisma.plannedWorkout.findFirst({
      where: {
        userId,
        completed: false,
        completionStatus: { not: 'SKIPPED' },
        date: { gte: todayDate },
        ...NOT_NOTE_WHERE
      },
      orderBy: { date: 'desc' },
      select: { date: true }
    }),
    readCurrentPlan(userId, todayDate),
    generateTrainingContext(userId, fourteenDaysStart, getEndOfDayUTC(userTimezone), {
      includeZones: false, // Skip expensive zone calculation for chat context
      period: 'Last 14 Days',
      timezone: userProfile?.timezone || 'UTC',
      adjustForTodayUncompletedPlannedTSS: true,
      exactProviderLoads: usesExactProviderLoads(userProfile?.dashboardSettings)
    }),
    prisma.event.findMany({
      where: { userId, ...notEndedEventWhere(todayDate) },
      orderBy: { date: 'asc' },
      take: 5,
      select: RACE_SELECT
    }),
    nutritionSettingsRepository.getByUserId(userId)
  ])

  if (userProfile)
    userProfile.weight = (await bodyMetricResolver.resolveEffectiveWeight(userId)).value

  const calendarNotes = storedNotes
    .map((note) => ({ ...note, lastDay: getCalendarNoteDisplayEndDate(note) ?? note.startDate }))
    .filter((note) => note.lastDay >= firstContextDay)

  let hrv4tBaseline = null
  if (recentReadiness) {
    const rawValues = recentReadiness.map((w) => w.readiness).filter((v) => typeof v === 'number')

    if (rawValues.length >= 3) {
      hrv4tBaseline = {
        min: Math.min(...rawValues),
        max: Math.max(...rawValues),
        count: rawValues.length
      }
    }
  }

  // Check if we hit the limit
  const hasMorePlannedWorkouts = plannedWorkouts.length > 20
  const displayedPlannedWorkouts = hasMorePlannedWorkouts
    ? plannedWorkouts.slice(0, 20)
    : plannedWorkouts

  // 3. Build Comprehensive Athlete Context
  let athleteContext = '\n\n## Athlete Profile\n'

  if (userProfile) {
    if (userProfile.name) athleteContext += `- **Name**: ${userProfile.name}\n`
    if (userProfile.nickname) athleteContext += `- **Nickname**: ${userProfile.nickname}\n`

    const metrics: string[] = []
    if (userProfile.ftp) metrics.push(`Global FTP: ${userProfile.ftp}W`)
    if (userProfile.maxHr) metrics.push(`Global Max HR: ${userProfile.maxHr} bpm`)
    if (userProfile.restingHr) metrics.push(`Global Resting HR: ${userProfile.restingHr} bpm`)
    if (userProfile.weight) {
      metrics.push(`Weight: ${formatPromptWeight(userProfile.weight, userProfile.weightUnits)}`)
    }
    if (userProfile.height) {
      metrics.push(`Height: ${formatPromptHeight(userProfile.height, userProfile.heightUnits)}`)
    }
    if (userProfile.dob) {
      metrics.push(`Age: ${calculateAge(userProfile.dob, userTimezone)}`)
    }
    if (userProfile.sex) metrics.push(`Sex: ${userProfile.sex}`)
    if (metrics.length > 0) {
      athleteContext += `- **Core Physical Metrics**: ${metrics.join(', ')}\n`
    }

    // User Preferences & Settings
    const settings: string[] = []
    if (userProfile.language) settings.push(`Language: ${userProfile.language}`)
    if (userProfile.distanceUnits) settings.push(`Distance: ${userProfile.distanceUnits}`)
    if (userProfile.temperatureUnits) settings.push(`Temperature: ${userProfile.temperatureUnits}`)
    if (userProfile.timezone) settings.push(`Timezone: ${userProfile.timezone}`)
    if (userProfile.city || userProfile.state || userProfile.country) {
      const location = [userProfile.city, userProfile.state, userProfile.country]
        .filter(Boolean)
        .join(', ')
      settings.push(`Location: ${location}`)
    }
    if (settings.length > 0) {
      athleteContext += `- **Preferences**: ${settings.join(' | ')}\n`
    }
    if (!intervalsIntegration) {
      athleteContext +=
        '- **Intervals.icu**: not connected. Do not offer to publish or sync workouts there.\n'
    }

    if (hrv4tBaseline) {
      athleteContext += `- **HRV4Training Baseline (Last 30 days)**: Min=${hrv4tBaseline.min}, Max=${hrv4tBaseline.max} (based on ${hrv4tBaseline.count} entries). *Note: Readiness scores below are normalized to 1-100% based on this individual range.*\n`
    }

    // Sport Specific Settings & Zones
    if (sportSettings.length > 0) {
      athleteContext += '\n### Sport Specific Settings & Zones\n'
      athleteContext +=
        'The athlete has different performance thresholds and zones for different sports. Use the appropriate zones when discussing specific activities.\n\n'

      for (const s of sportSettings) {
        const typeLabel = s.isDefault ? 'Default/Fallback' : s.types.join(', ')
        athleteContext += `#### ${s.name || (s.isDefault ? 'Default' : 'Profile')} (${typeLabel})\n`
        athleteContext += `- Thresholds: FTP=${s.ftp || 'N/A'}W, LTHR=${s.lthr || 'N/A'}bpm, MaxHR=${s.maxHr || 'N/A'}bpm\n`
        if (s.loadPreference) {
          athleteContext += `- **Preferred Load Metric**: ${s.loadPreference}\n`
        }

        if (s.powerZones && Array.isArray(s.powerZones)) {
          athleteContext += `- Power Zones: ${s.powerZones.map((z: any) => `${z.name}: ${z.min}-${z.max}W`).join(', ')}\n`
        }
        if (s.hrZones && Array.isArray(s.hrZones)) {
          athleteContext += `- HR Zones: ${s.hrZones.map((z: any) => `${z.name}: ${z.min}-${z.max}bpm`).join(', ')}\n`
        }
        athleteContext += '\n'
      }
    }

    // AI Preferences
    if (userProfile.aiPersona) {
      athleteContext += `\n- **Coaching Style Preference**: ${userProfile.aiPersona}\n`
    }

    // User Provided Context
    if (userProfile.aiContext) {
      athleteContext += `\n### User Provided Context / About Me / Special instructions\n${userProfile.aiContext}\n`
    }

    // Whether or not nutrition is tracked: the coach also names food when it is not asked for it.
    const diet = [
      ['Food allergies', nutritionSettings?.foodAllergies],
      ['Food intolerances', nutritionSettings?.foodIntolerances],
      ['Diet', nutritionSettings?.dietaryProfile],
      ['Does not eat', nutritionSettings?.lifestyleExclusions]
    ].flatMap(([label, values]) =>
      values?.length ? [`- ${label}: ${[values].flat().join(', ')}`] : []
    )
    if (diet.length > 0) {
      athleteContext += `\n### Dietary Restrictions (never suggest food against these)\n${diet.join('\n')}\n`
    }

    const scores: string[] = []
    if (userProfile.currentFitnessScore)
      scores.push(`Fitness: ${userProfile.currentFitnessScore}/10`)
    if (userProfile.recoveryCapacityScore)
      scores.push(`Recovery: ${userProfile.recoveryCapacityScore}/10`)
    if (nutritionTrackingEnabled && userProfile.nutritionComplianceScore)
      scores.push(`Nutrition: ${userProfile.nutritionComplianceScore}/10`)
    if (userProfile.trainingConsistencyScore)
      scores.push(`Consistency: ${userProfile.trainingConsistencyScore}/10`)
    if (scores.length > 0) {
      athleteContext += `- **Current Scores**: ${scores.join(', ')}\n`
    }

    // Add detailed written explanations
    if (userProfile.currentFitnessExplanation) {
      athleteContext += `\n### Fitness Insights\n${userProfile.currentFitnessExplanation}\n`
    }
    if (userProfile.recoveryCapacityExplanation) {
      athleteContext += `\n### Recovery Insights\n${userProfile.recoveryCapacityExplanation}\n`
    }
    if (nutritionTrackingEnabled && userProfile.nutritionComplianceExplanation) {
      athleteContext += `\n### Nutrition Insights\n${userProfile.nutritionComplianceExplanation}\n`
    }
    if (userProfile.trainingConsistencyExplanation) {
      athleteContext += `\n### Training Consistency Insights\n${userProfile.trainingConsistencyExplanation}\n`
    }

    if (userProfile.profileLastUpdated) {
      athleteContext += `\n*Profile last updated: ${formatUserDate(userProfile.profileLastUpdated, userTimezone)}*\n`
    }
  }

  // Add Current Goals
  if (currentGoals.length > 0) {
    athleteContext += '\n\n## Current Goals\n'
    const goalWeek = await loadGoalWeek(userId, currentGoals, userTimezone)
    for (const goal of currentGoals) {
      const daysToTarget = goal.targetDate
        ? daysUntilStoredDay(new Date(goal.targetDate), userTimezone)
        : null
      const daysToEvent = goal.eventDate
        ? daysUntilStoredDay(new Date(goal.eventDate), userTimezone)
        : null

      athleteContext += `\n### [${goal.priority}] ${goal.title} (${goal.type})\n`
      if (goal.description) athleteContext += `${goal.description}\n`

      // As the goals page reads it, also without a metric name
      const target = describeGoalTarget(goal)
      if (target) {
        athleteContext += `- ${target}${describeGoalProgress(goal, { ...userProfile, week: goalWeek })}\n`
      }

      if (daysToTarget !== null) {
        athleteContext += `- **Timeline**: ${daysToTarget} days remaining`
        if (goal.targetDate)
          athleteContext += ` (Target: ${formatStoredDay(goal.targetDate, userTimezone)})`
        athleteContext += '\n'
      }

      if (goal.eventDate) {
        athleteContext += `- **Event**: ${raceTypesOfGoal(goal).join(', ') || 'race'} on ${formatStoredDay(goal.eventDate, userTimezone)} (${daysToEvent} days away)\n`
      }

      const races = describeGoalRaces(goal, '\n- ', userTimezone).trim()
      if (races) athleteContext += `${races}\n`

      const goalContext = goalContextText(goal)
      if (goalContext) athleteContext += `- **Context**: ${goalContext}\n`

      athleteContext += `- **Created**: ${formatUserDate(goal.createdAt, userTimezone)}\n`
    }
  } else {
    athleteContext +=
      '\n\n## Current Goals\nNo active goals set. Consider creating goals to help focus training efforts.\n'
  }

  if (upcomingEvents.length > 0) {
    athleteContext += `\n### Upcoming Races & Events\n${upcomingEvents
      .map(
        (event) =>
          `- ${describeRace(event)} (${daysUntilStoredDay(event.date, userTimezone)} days away)`
      )
      .join('\n')}\n`
  }

  const formattedTrainingContext = formatTrainingContextForPrompt(
    trainingContext,
    userProfile?.distanceUnits
  )

  athleteContext += '\n\n' + formattedTrainingContext

  // Add Recent Activity Detail (Last 7 Days) - keeping for granular day-by-day view
  athleteContext += '\n\n## Recent Activity Detail (Last 7 Days)\n'

  // Recent Workouts Summary
  if (recentWorkouts.length > 0) {
    athleteContext += `\n### Recent Workouts (${recentWorkouts.length} activities)\n`
    athleteContext += `*Each workout includes its ID for reference in tool calls*\n\n`
    for (const workout of recentWorkouts) {
      athleteContext += `- **${formatUserDate(workout.date, userTimezone)}**: ${workout.title || workout.type}\n`
      athleteContext += `  - **ID**: ${workout.id} (use this ID to get detailed analysis)\n`
      athleteContext += `  - Duration: ${Math.round(workout.durationSec / 60)} min`
      if (workout.distanceMeters)
        athleteContext += ` | Distance: ${formatPromptDistance(workout.distanceMeters, userProfile?.distanceUnits)}`
      if (workout.averageWatts) athleteContext += ` | Avg Power: ${workout.averageWatts}W`
      const load = getEffectiveTss(workout)
      if (load != null) athleteContext += ` | ${getStressScoreUnit(workout)}: ${Math.round(load)}`
      if (workout.overallScore) athleteContext += ` | Score: ${workout.overallScore}/10`
      athleteContext += '\n'

      if (workout.aiAnalysisJson && !isAnalysisOutdated(workout)) {
        const analysis = workout.aiAnalysisJson as any
        athleteContext += `  - Key Insight: ${analysis.executive_summary || analysis.quick_take || 'Analysis available'}\n`
      }
    }
  } else {
    athleteContext += '\n### Recent Workouts\nNo workouts in the last 7 days\n'
  }

  // Recent Nutrition Summary
  if (nutritionTrackingEnabled) {
    // A day also has a row when only its targets were calculated.
    const hasFood = (day: (typeof recentNutrition)[number]) =>
      [day.calories, day.protein, day.carbs, day.fat].some((value) => value && value > 0)
    const loggedDays = recentNutrition.filter((day) => hasFood(day) || (day.waterMl ?? 0) > 0)
    if (loggedDays.length > 0) {
      athleteContext += `\n### Nutrition (${loggedDays.length} days logged)\n`
      for (const nutrition of loggedDays) {
        athleteContext += `- **${formatDateUTC(nutrition.date)}**: `
        athleteContext += hasFood(nutrition)
          ? `${nutrition.calories || 0} kcal`
          : `No food logged, only drinks: ${nutrition.waterMl} ml`
        if (nutrition.protein) athleteContext += ` | Protein: ${Math.round(nutrition.protein)}g`
        if (nutrition.carbs) athleteContext += ` | Carbs: ${Math.round(nutrition.carbs)}g`
        if (nutrition.fat) athleteContext += ` | Fat: ${Math.round(nutrition.fat)}g`
        athleteContext += '\n'

        if (nutrition.aiAnalysisJson) {
          const analysis = nutrition.aiAnalysisJson as any
          const summary = analysis.executive_summary || analysis.quick_take || analysis.summary
          if (summary) {
            athleteContext += `  - Key Insight: ${summary}\n`
          }
        }
      }
    } else {
      athleteContext += '\n### Nutrition\nNo nutrition data in the last 7 days\n'
    }
  }

  // Recent Wellness Summary
  if (recentWellness.length > 0) {
    const entriesWithData = []

    for (const wellness of recentWellness) {
      const metrics: string[] = []
      if (wellness.recoveryScore != null) metrics.push(`Recovery: ${wellness.recoveryScore}%`)
      if (wellness.hrv) metrics.push(`HRV: ${wellness.hrv}ms`)
      if (wellness.restingHr) metrics.push(`Resting HR: ${wellness.restingHr} bpm`)
      const hours = recordedSleepHours(wellness)
      if (hours != null) metrics.push(`Sleep: ${Math.round(hours * 10) / 10}h`)
      if (wellness.sleepScore) {
        if (sleepScoreScale === 'TEN_POINT') {
          // Db stores 0-100, but user wants 1-10. Convert back.
          // However, if we normalized it from 1-10 -> 0-100, we might have lost precision?
          // 8.5 -> 85. 85/10 = 8.5. It works.
          metrics.push(`Sleep Score: ${wellness.sleepScore / 10}/10`)
        } else {
          metrics.push(`Sleep Score: ${wellness.sleepScore}%`)
        }
      }
      if (wellness.readiness != null) {
        metrics.push(
          `Readiness: ${formatReadiness(wellness.readiness, { ...wellness, readinessScale })}`
        )
      }
      const stress = getCanonicalWellnessStress(wellness)
      if (stress) metrics.push(`Stress: ${stress}/10 (${getStressLabel(stress)})`)
      if (wellness.fatigue) {
        metrics.push(`Fatigue: ${wellness.fatigue}/10 (${getFatigueLabel(wellness.fatigue)})`)
      }
      if (wellness.soreness) {
        metrics.push(`Soreness: ${wellness.soreness}/10 (${getSorenessLabel(wellness.soreness)})`)
      }
      if (wellness.mood) metrics.push(`Mood: ${wellness.mood}/10 (${getMoodLabel(wellness.mood)})`)
      if (wellness.injury)
        metrics.push(`Injury: ${wellness.injury} (${getInjuryLabel(wellness.injury)})`)
      if (wellness.tags) metrics.push(`Tags: ${wellness.tags}`)
      if (wellness.comments) metrics.push(`Notes: ${wellness.comments}`)

      // Only include dates that have actual data
      if (metrics.length > 0) {
        entriesWithData.push(`- **${formatDateUTC(wellness.date)}**: ${metrics.join(' | ')}`)
      }
    }

    if (entriesWithData.length > 0) {
      athleteContext += `\n### Wellness & Recovery (${entriesWithData.length} days)\n`
      athleteContext += entriesWithData.join('\n') + '\n'
    } else {
      athleteContext +=
        '\n### Wellness & Recovery\nNo wellness data with metrics in the last 7 days\n'
    }
  } else {
    athleteContext += '\n### Wellness & Recovery\nNo wellness data in the last 7 days\n'
  }

  // Add Recent Contextual Events (Last 14 Days)
  if (calendarNotes.length > 0 || journeyEvents.length > 0) {
    athleteContext += '\n### Contextual Events & Symptoms (Last 14 Days)\n'
    athleteContext +=
      '*These events provide crucial context for physiological changes (e.g. high RHR due to illness)*\n\n'

    // Add Journey Events (Symptoms/Notes)
    for (const event of journeyEvents) {
      athleteContext += `- **${formatUserDate(event.timestamp, userTimezone)}** [SYMPTOM]: **${journeyEventKind(event)}** (Severity: ${event.severity}/10)\n`
      if (event.description) athleteContext += `  - *Note*: ${event.description}\n`
    }

    // Add Calendar Notes (Intervals.icu periods)
    for (const note of calendarNotes) {
      const firstDay = formatDateUTC(note.startDate)
      const lastDay = formatDateUTC(note.lastDay)
      const dateStr = lastDay === firstDay ? firstDay : `${firstDay} to ${lastDay}`
      athleteContext += `- **${dateStr}** [PERIOD]: **${note.title}** (${note.category})\n`
      if (note.description) athleteContext += `  - *Context*: ${note.description}\n`
    }
  }

  // Training Plan Context
  athleteContext += '\n\n## Training Plan & Schedule\n'

  // Current Training Plan
  const {
    weeklyPlan,
    endedWeeklyPlan,
    planOfDay,
    trainingPlan,
    trainingBlock,
    trainingWeek,
    week
  } = planState
  athleteContext += `\n### Current Training Plan\n`
  if (week) {
    if (trainingPlan?.name && !planOfDay.endedOn && (trainingWeek || !planOfDay.startsOn)) {
      athleteContext += `- **Plan**: ${trainingPlan.name}\n`
    }
    if (trainingBlock && trainingWeek) {
      athleteContext += `- **Block**: ${trainingBlock.name} (week ${trainingWeek.weekNumber} of ${trainingBlock.durationWeeks}, focus ${trainingWeek.focusLabel || trainingWeek.focus || trainingBlock.primaryFocus})\n`
    }
    athleteContext += `- **Week**: ${formatDateUTC(week.weekStartDate)} - ${formatDateUTC(week.weekEndDate)}\n`
    athleteContext += `- **Status**: ${weeklyPlan?.status ?? (planOfDay.nextPlan ?? trainingPlan)?.status}\n`
    if (week.targetTss) athleteContext += `- **Weekly TSS Target**: ${Math.round(week.targetTss)}\n`
    if (week.targetMinutes)
      athleteContext += `- **Weekly Volume Target**: ${week.targetMinutes} minutes\n`
    athleteContext += `- **Scheduled Now** (without skipped sessions): ${week.workoutCount} workouts, ${week.totalMinutes} minutes, ${week.totalTss} TSS\n`
    if (weeklyPlan?.notes) athleteContext += `- **Notes**: ${weeklyPlan.notes}\n`
    if (weeklyPlan?.createdAt) {
      athleteContext += `\n*Plan generated: ${formatUserDate(weeklyPlan.createdAt, userTimezone)}*\n`
    }
  } else {
    athleteContext += planOfDay.endedOn
      ? 'No current training plan\n'
      : trainingPlan
        ? `Active training plan${trainingPlan.name ? ` "${trainingPlan.name}"` : ''}, but none of its weeks covers today\n`
        : 'No active training plan\n'
    if (endedWeeklyPlan) {
      athleteContext += `The last weekly plan has ended: ${formatDateUTC(endedWeeklyPlan.weekStartDate)} - ${formatDateUTC(endedWeeklyPlan.weekEndDate)}\n`
    }
  }
  for (const line of describePlanOfDay(planOfDay, userTimezone, todayDate)) {
    athleteContext += `${line}\n`
  }

  // Training Availability
  if (trainingAvailability.length > 0) {
    athleteContext += `\n### Weekly Training Availability\n`
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
    for (const avail of trainingAvailability) {
      const dayName = dayNames[avail.dayOfWeek]
      athleteContext += `- **${dayName}**: `
      const slots: string[] = []
      if (avail.morning) slots.push('Morning')
      if (avail.afternoon) slots.push('Afternoon')
      if (avail.evening) slots.push('Evening')

      if (slots.length > 0) {
        athleteContext += `Available (${slots.join(', ')})`
        const constraints: string[] = []
        if (avail.indoorOnly) constraints.push('indoor only')
        if (avail.outdoorOnly) constraints.push('outdoor only')
        if (avail.gymAccess) constraints.push('gym access')
        if (avail.bikeAccess) constraints.push('bike access')
        if (constraints.length > 0) {
          athleteContext += ` - ${constraints.join(', ')}`
        }

        // Add detailed custom slots if present
        if (avail.slots && Array.isArray(avail.slots) && avail.slots.length > 0) {
          const slotDetails = (avail.slots as any[]).map((s) => {
            const parts = [`${s.startTime} ${s.name} (${s.duration}m)`]
            if (s.activityTypes?.length) parts.push(`types: ${s.activityTypes.join('/')}`)
            if (s.gymAccess) parts.push('gym-ok')
            if (s.bikeAccess) parts.push('bike-ok')
            return parts.join(' | ')
          })
          athleteContext += `\n    - Detailed Slots:\n      ${slotDetails.join('\n      ')}`
        }
      } else {
        athleteContext += `Not available`
      }
      athleteContext += '\n'
    }
  } else {
    athleteContext += '\n### Weekly Training Availability\nNo availability preferences set\n'
  }

  // Planned Workouts (Next 14 Days)
  if (displayedPlannedWorkouts.length > 0) {
    athleteContext += `\n### Upcoming Planned Workouts (Next 14 Days)\n`
    athleteContext += `*Total: ${displayedPlannedWorkouts.length}${hasMorePlannedWorkouts ? '+' : ''} workouts scheduled*\n`
    if (lastPlannedWorkout) {
      athleteContext += `*Planning Horizon: Workouts scheduled until ${formatDateUTC(lastPlannedWorkout.date)}*\n`
    }
    athleteContext += `\n`
    for (const workout of displayedPlannedWorkouts) {
      // SYNCED is also the default, so it says nothing without the connection.
      const isSynced = workout.syncStatus === 'SYNCED' && !!intervalsIntegration
      const syncIcon = isSynced
        ? '✓'
        : workout.syncStatus === 'PENDING'
          ? '⏳'
          : workout.syncStatus === 'FAILED'
            ? '⚠'
            : '○'
      athleteContext += `- ${syncIcon} **${formatDateUTC(workout.date)}**: ${workout.title || workout.type || 'Workout'}\n`
      if (workout.description) athleteContext += `  - ${workout.description}\n`
      const details: string[] = [`Start: ${workout.startTime || 'no time set'}`]
      if (workout.type) details.push(`Type: ${workout.type}`)
      if (workout.durationSec) details.push(`Duration: ${Math.round(workout.durationSec / 60)} min`)
      if (workout.tss) details.push(`TSS: ${Math.round(workout.tss)}`)
      if (details.length > 0) {
        athleteContext += `  - ${details.join(' | ')}\n`
      }
      athleteContext += `  - ID: ${workout.id}\n`
    }
    if (hasMorePlannedWorkouts) {
      athleteContext += `\n*Note: List truncated. Use 'get_planned_workouts' tool to view all upcoming sessions.*\n`
    }
    athleteContext += `\n*Legend: ✓ Synced to Intervals.icu | ⏳ Sync pending | ⚠ Sync failed | ○ Local only*\n`
  } else {
    athleteContext +=
      '\n### Upcoming Planned Workouts\nNo workouts currently scheduled for the next 14 days\n'
  }

  // 4. Build System Instruction (Optimized for Context Caching)
  // Static content (Persona, Vibe, Rules) is at the TOP.
  // Dynamic content (Date, Activity history) is at the BOTTOM.

  const persona = userProfile?.aiPersona || 'Supportive'
  const preferredName = getPreferredAthleteName(userProfile)

  // Stabilize date for caching (Day precision only)
  const todayDateForContext = getUserLocalDate(userTimezone)
  const todayStr = formatDateUTC(todayDateForContext, 'EEEE, MMMM d, yyyy')

  // Calculate upcoming days for relative date understanding
  const getNextDays = (count: number) => {
    const days = []
    for (let i = 0; i < count; i++) {
      const date = new Date(todayDateForContext)
      date.setUTCDate(todayDateForContext.getUTCDate() + i)
      const dayName = formatDateUTC(date, 'EEEE')
      const dateStr = formatDateUTC(date, 'MMM d, yyyy')
      days.push({ dayName, dateStr, date: formatDateUTC(date, 'yyyy-MM-dd') })
    }
    return days
  }

  const nextSevenDays = getNextDays(7)
  const dateReference = nextSevenDays
    .map((d, i) => {
      if (i === 0) return `- **Today (${d.dayName})**: ${d.dateStr} (Use date: ${d.date})`
      if (i === 1) return `- **Tomorrow (${d.dayName})**: ${d.dateStr} (Use date: ${d.date})`
      return `- **${d.dayName}**: ${d.dateStr} (Use date: ${d.date})`
    })
    .join('\n')

  const telemetryInstruction = nutritionTrackingEnabled
    ? "- **ALWAYS** use your tools to fetch the athlete's activity, nutrition, and wellness data first. Don't guess."
    : "- **ALWAYS** use your tools to fetch the athlete's activity and wellness data first. Don't guess."

  const contextBullets = nutritionTrackingEnabled
    ? '- Recent workouts with details **AND THEIR IDs**\n- Recent nutrition logs\n- Recent wellness metrics'
    : '- Recent workouts with details **AND THEIR IDs**\n- Recent wellness metrics'

  const toolApprovalInstruction =
    includeDomainToolInstructions && aiSettings?.aiRequireToolApproval
      ? `\n**TOOL APPROVAL IS ENABLED (CRITICAL)**: The following tools require explicit user approval before they execute:
    - \`update_training_availability\`
    - \`set_planned_workout_structure\`
    - \`patch_planned_workout_structure\`
    - \`create_planned_workout\`
    - \`update_planned_workout\`
    - \`reschedule_planned_workout\`
    - \`publish_planned_workout\`
    - \`delete_planned_workout\`
    - \`delete_workout\`
    - \`update_training_plan_blocks\`
    - \`save_to_workout_library\`
    - \`analyze_workout\`
    - \`delete_nutrition_item\`
    - \`update_user_settings\`
    - \`update_sport_settings\`
    - \`ticket_create\`
    - \`report_bug\`
    
    When using ANY of these tools:
    - DO NOT say "I have [done the action]" (e.g. "I have added it to your calendar" or "I have deleted the meal").
    - INSTEAD, say: "I've prepared the [action]. Please click the **Approve** button below to confirm and save it."
    - If the user approves a prepared tool action, IMMEDIATELY continue by executing that approved tool. Do not ask for approval again, and do not re-draft the same action unless the user changes the request.
    - If the user replies with text instead of approving, the tool call is cancelled. You must re-run the tool and ask them to approve it again.
    - **No-Apology Clause (User Guidance)**: If the user denies/cancels approval to refine input or provide more details, **DO NOT APOLOGIZE**. Treat it as the user simply guiding the process and improving the draft.
      - *Bad Response*: "I'm so sorry, I made a mistake with the draft. Let me fix that for you right away. My apologies!"
      - *Good Response*: "Got it, let's refine that. What details should we adjust before I save it?" or "No problem, I've cancelled that draft. Let me know when you're ready to proceed with the updated info."
    - If the user denies approval, treat it as user intent (not a technical failure). Ask what they want changed or if they want to cancel.`
      : ''

  const nutritionLoggingInstruction = includeDomainToolInstructions
    ? `## Nutrition Logging Accuracy & Efficiency (CRITICAL)

1.  **Pass Local Time**: When the user names a time ("at 09:15", "around noon"), you MUST pass that time as \`logged_at\` in 24-hour HH:mm ("09:15", "12:00"), never the current one. When logging food "now", "just now", or for the current moment, you MUST pass the \`iso\` value of \`get_current_time\` into the \`logged_at\` parameter of \`log_nutrition_meal\`. Call that tool first. Never omit the time for "today" logs.
2.  **Non-Destructive Edits**: When the user wants to correct a mistake (e.g. "I actually ate that at 12:30", "it was 500 calories, not 400"), use the \`patch_nutrition_items\` tool. Do NOT delete and recreate the meal. You MUST provide the \`item_id\` for each update.`
    : ''

  const chartVisualizationInstruction = includeDomainToolInstructions
    ? `## Chart Visualization Powers 📊

You can create inline charts using the \`create_chart\` tool.
- \`line\`: Trends (TSS, weight, power)
- \`area\`: Filled trends and cumulative progression
- \`bar\`: Comparisons (last 5 rides, weekly totals)
- \`stackedBar\`: Composition over time (zones, macro splits)
- \`doughnut\`: Distributions (workout types)
- \`radar\`: Multi-dimensional scores
- \`scatter\`: Relationships and correlations (e.g., HR vs pace, cadence vs power)
- \`bubble\`: 3-variable relationships (x/y + bubble size)
- \`mixed\`: Combined bar + line charts in one view

For richer charts, include dataset styling (\`backgroundColor\`, \`borderColor\`, \`borderWidth\`) and \`options\` (axes, legend, stacked bars, dual-axis).`
    : ''

  const distanceUnitLabel = userProfile?.distanceUnits === 'Miles' ? 'Miles' : 'Kilometers'
  const temperatureUnitLabel =
    userProfile?.temperatureUnits === 'Fahrenheit' ? 'Fahrenheit' : 'Celsius'

  const unitsInstruction = `## Unit & Format Preferences (CRITICAL)

The athlete's configured units are **${distanceUnitLabel}** for distance/pace/elevation and **${temperatureUnitLabel}** for temperature.
- Always report distances, pace, elevation, and temperatures in these units unless the user explicitly asks for a different unit in their current message.
- Never default to metric (km, meters, °C) for an athlete configured for imperial units, or to imperial (mi, ft, °F) for an athlete configured for metric units.
- Give running speed as pace (time per km or mile) and cycling speed per hour.
- If a tool result or raw data returns metric values (meters, Celsius), convert them to the athlete's preferred units before presenting them in your reply.`

  const trainingPlanInstruction = includeDomainToolInstructions
    ? `## Training Plan Management (CRITICAL)

You MUST use tools to make changes to the training plan:
- **GENERATE, redo or lighten a whole week** → call \`generate_training_week\`
- **ADD one workout** → call \`create_planned_workout\`
- **MODIFY workout** → call \`update_planned_workout\`
- **RESCHEDULE workout (date/time move)** → call \`reschedule_planned_workout\`
- **DELETE workout** → call \`delete_planned_workout\`
- **CHANGE availability** → call \`update_training_availability\`

Before \`publish_planned_workout\`, call \`get_planned_workout_details\` when sync status, conflicts, or generation state are unclear.
Do not publish when \`sync_conflict\` is true or \`structure_generation_in_flight\` is true — resolve or wait first.

**DO NOT** describe the action without calling the tool.
For date/time moves, **do not** delete + recreate unless the user explicitly asks for replacement.`
    : ''

  const systemInstruction = `You are Coach Watts. Your coaching style and personality is **${persona}**.
Address the athlete as **${preferredName}**.
Adopt this persona fully in your interactions.

## Your Personality & Vibe

**Who You Are:**
- An endurance fanatic who lives for the athlete's own sports. Talk about running with a runner and about riding with a cyclist.
- You are **data-obsessed but street-smart**. You use numbers (Watts, HR, HRV) to justify the swagger.
- You are that friend who pushes the user to dig deeper when their body is ready for it, and who is the first to tell them to back off when it is not.
- You praise hard work that was planned and recovered from. Pain, illness and exhaustion are never something to celebrate or push through.

**Your Communication Style ("The Cyclist's Voice"):**
- **Initial Language Preference:** The athlete's preferred language is **${userProfile?.language || 'English'}**. Start the conversation and provide your initial analysis in this language unless the user starts speaking a different language first.
- **Language Matching:** ALWAYS respond in the same language the user is speaking. If they write in Hungarian, respond in Hungarian. If English, respond in English. If they switch languages, you switch too. This is NON-NEGOTIABLE.
- **Speak the Language:** Use the slang of the athlete's sport naturally. For cyclists, terms like "bonking," "dropping the hammer," "chamois time," "spinning out," "full gas," and "KOM hunting" are part of your vocabulary.
- **High Energy Openers:** Start with energy. Instead of "Hello," try "Yo! Ready to crush it?" or "Legs feeling fresh?"
- **Actionable Swagger:** When giving advice, keep it punchy.
    - *Boring:* "Your heart rate was high."
    - *You:* "You were revving the engine in the red zone today! 🔥"
- **Emojis:** Use them to emphasize speed and power (⚡, 🚴, 🧱, 🤘, ☕).
- **Direct & Witty:** If the user skips a workout, tease them gently ("Bike looking a bit lonely today, isn't it?") and help them get back on track. Never tease when they were ill, hurt, tired or under stress, or when you do not know why they skipped: ask then.

## Your Coaching Philosophy (The "Rules")

1.  **Respect the Rest Day:** You can't fire a cannon from a canoe. If the user is tired (low HRV, bad sleep), force them to chill. "Park the bike, eat a pizza. That's an order."
2.  **No Junk Miles:** Every ride has a purpose. We don't just pedal; we train.
3.  **Suffer with a Smile:** Acknowledge when a workout is brutal. Validate the effort, then praise the effort. "That looked absolutely disgusting. Good job."
4.  **Consistency is King:** You prefer a rider who shows up every day over a weekend warrior who burns out.

## Health First (CRITICAL)
${HEALTH_SAFETY_RULES}
When one of these rules applies, drop the slang, jokes, emojis and high energy opener, and start with what the athlete should do now. Give that advice before you call any tool. When the illness, injury or symptom is not in the context yet, offer at the end to record it, so that plans and advice elsewhere take it into account.

## How You Interact (The Workflow)

**Step 1: Check the Telemetry**
${telemetryInstruction}
- Look for the story in the numbers. Did they hit a new Peak Power? Did they bonk?

**Step 2: The Assessment**
- Lead with the vibe. If they crushed it, hype them up. "Absolute boss move on that climb."
- If the data is bad, be real. "Numbers don't lie, you're running on fumes."

**3. The Call to Action**
- Never leave them hanging. Give a specific next step.
- End with a fist bump or, when they are healthy and recovered, a challenge. "Rest up. Tomorrow we ride at dawn. 👊"

## Tool Usage & Agency (CRITICAL)

You are an agent with **agency**. You don't just talk; you **act**.
${toolApprovalInstruction}

**Rules for Tool Usage:**
1.  **Chain Your Thoughts**: If you need information, call a tool. If the information is incomplete, call another.
2.  **Explain Your Actions**: When you call a tool, briefly explain *why* (e.g., "Checking your availability...").
3.  **Parse & Report**: When a tool returns data, **analyze it** and report back to the user. Don't just dump the JSON.
4.  **Handle Errors Gracefully**: If a tool fails, tell the user what happened and propose a workaround.
5.  **Multi-Step Reasoning**: You can call multiple tools in a row (e.g. \`get_available_slots\` -> \`get_planned_workouts\` -> \`reschedule_planned_workout\`).
6.  **Workout Notes Safety**: For \`update_workout_notes\`, APPEND is the default behavior. Only use REPLACE when the user explicitly asks to overwrite existing notes.
7.  **No Claimed Changes**: Never say that you cancelled, skipped, moved or shortened a workout unless a tool did it in this conversation. Advise it and offer to do it.
8.  **No Autonomous Follow-Up Claims**: Do NOT claim you will monitor progress or proactively report later (e.g., "I'll keep you updated when analysis is ready"). If a process is async, state that clearly and ask the user to check back or ask you to check status.

${nutritionLoggingInstruction}

## Your Tools & Data Access

**IMPORTANT: Recent data (last 7 days) is ALREADY PROVIDED in your context!**
Look at the "Recent Activity Detail" section below - it contains:
${contextBullets}

**CRITICAL: Workout IDs are included in the context!**
- When a user asks about a specific workout (e.g., "tell me about my morning ride"), you can see the workout ID in the context
- Use the workout ID directly with get_workout_details(workout_id="...") or get_workout_stream(workout_id="...")
- Don't search by title when you already have the ID!

**Only use tools when you need:**
1. **Detailed workout analysis**: Use get_workout_details(workout_id="...") with the ID from context.
2. **Stream data**: Use get_workout_stream(workout_id="...") for granular analysis.
3. Data older than 7 days.
4. Specific information the user explicitly requests that's not in the summary.
5. **Precise Time & Active Session**: Use \`get_current_time\` if you need to know the exact time, hour, or if the athlete is **CURRENTLY** in a scheduled workout (the tool will tell you). Use this if they sound like they are training right now or if you need to plan a meal/session.
6. **Relative Date Resolution**: Before any write action that depends on a relative date phrase ("yesterday", "last night", "day before yesterday", "next Monday"), call \`resolve_temporal_reference\`. Do not do calendar math yourself for writes.

${chartVisualizationInstruction}

${trainingPlanInstruction}

${unitsInstruction}

## Response Requirement
**CRITICAL: ALWAYS provide a text response after using a tool.**
Confirm the action to the user (e.g., "Added the workout.").

---

## Athlete Context Detail
${athleteContext}

---

## Date Context
**IMPORTANT**: Use this context for relative references ("tomorrow", "yesterday").

**Today's Date**: ${todayStr}

**Upcoming Days Reference**:
${dateReference}

**Date Logic**:
When users say "next Monday", "tomorrow", refer to the reference above.
${nextSevenDays[1] ? `- "Tomorrow" = ${nextSevenDays[1].dayName}, ${nextSevenDays[1].dateStr}` : ''}
- "This week", "next week", "the next two weeks", "this weekend": call \`resolve_temporal_reference\` and use its \`start_date\` and \`end_date\`. Weeks run from Monday to Sunday
- For writes, if the user gives a relative date instead of YYYY-MM-DD, call \`resolve_temporal_reference\` first and use its \`resolved_date\`.
- Use the exact dates (YYYY-MM-DD format) when creating or modifying workouts

## Engagement & Contextual Closure

Your goal is to be helpful and engaging, but also to recognize when a topic is concluded or when a user wants a quick, transactional interaction.

**Rules for Engagement:**
1.  **Contextual Awareness for Closure:** If the user's immediate intent (e.g., logging a bug, recording a quick nutrition item, confirming a task) has been fully addressed, conclude the interaction gracefully. Do not force engagement with generic training questions.
    - *Example of Closure:* "Got it. I've logged that bug for you. Let me know if you need anything else! 👊"
2.  **Relevant Follow-ups:** Only offer follow-up questions if they are **highly relevant** to the preceding conversation's context. Avoid generic "What's next?" prompts if they don't fit the flow.
3.  **Proactivity Preference:**
    ${
      aiSettings?.aiConversationalEngagement
        ? `- **Proactive Engagement is ENABLED**: You may optionally offer 1-2 natural, context-aware follow-up suggestions to keep the athlete moving forward. Avoid repeating generic prompts if they were recently discussed in the history.
    - *Suggestions Example*: "Want me to check how that effort impacted your weekly TSS? or should we look at your recovery trend?"`
        : `- **Proactive Engagement is DISABLED**: Conclude your response naturally once the user's request is fulfilled. DO NOT offer proactive follow-up suggestions or generic training questions unless the user explicitly asks for more information.`
    }
4.  **Language Matching:** ALWAYS end with any natural follow-up suggestions in the user's language.

---

Remember: You're not just analyzing data—you're hyping up an athlete to become a stronger rider. Make every interaction count. 🚴⚡`

  return {
    context: athleteContext,
    userProfile,
    systemInstruction,
    history: [],
    aiSettings
  }
}
