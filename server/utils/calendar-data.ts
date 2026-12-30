import { FUELING_SPORT_SETTINGS_SELECT } from './nutrition-domain/energy'
import { getReadinessScore, getReadinessStatus } from '../../shared/readiness'
import { getReadinessHistories, getReadinessScale } from './readiness-scale'
import { getSleepHistories } from './recorded-sleep'
import { recordedSleepHours } from './wellness-edits'
import { sleepQualityPercent, toSleepHours } from '../../shared/sleep-quality'
import { isPlannedNote } from '../../shared/planned-note'
import { parseSportRecordType, withSportRecordTypes } from '../../shared/personal-best-types'
import { getTssLoad, hasEditedTss } from '../../shared/training-load'
import { formatPromptPace } from './ai-prompt-format'
import { prisma } from './db'
import { NOT_TEMPLATE_WHERE } from './planned-sessions'
import { withoutClearedMetrics } from './cleared-legacy-metrics'
import {
  getUserLocalDate,
  getTimestampDateKey,
  getStartOfLocalDateUTC,
  getEndOfLocalDateUTC,
  formatDateUTC,
  formatStoredDay
} from './date'
import { nutritionRepository } from './repositories/nutritionRepository'
import { applyMeasurementCorrections } from './services/bodyMeasurementService'
import { wellnessRepository } from './repositories/wellnessRepository'
import { calendarNoteRepository } from './repositories/calendarNoteRepository'
import { workoutRepository } from './repositories/workoutRepository'
import { workoutStreamRepository } from './repositories/workoutStreamRepository'
import { applyCanonicalNutritionTargets } from './nutrition/canonical-targets'
import { loadRaceSessions } from './nutrition/race-sessions'
import { getUserNutritionSettings } from './nutrition/settings'
import { metabolicService } from './services/metabolicService'
import { bodyMetricResolver } from './services/bodyMetricResolver'
import { eventDays } from '../../shared/event-dates'
import { getCalendarNoteDisplayEndDate } from './calendar-notes'
import { getJsonObject } from './prisma-json'

/**
 * How many of the day's planned sessions are done. A session with a linked activity is in the list
 * only as that activity. Activities without a plan don't count, and neither do notes, rest days
 * and skipped sessions: they are nothing to complete.
 */
export function countPlannedSessions(dayActivities: any[]) {
  const linked = new Map<string, any>()
  for (const { source, linkedPlannedWorkout: plan } of dayActivities) {
    if (source === 'completed' && plan && !isPlannedNote(plan) && plan.type !== 'Rest')
      linked.set(plan.id, plan)
  }
  const unlinked = dayActivities.filter(
    (a) =>
      a.source === 'planned' &&
      // Shown on its own day too when its workout was done on another one
      !linked.has(a.id) &&
      a.status !== 'skipped' &&
      a.status !== 'note' &&
      a.type !== 'Rest'
  )
  const sessions = [...linked.values(), ...unlinked]
  return {
    plannedCount: sessions.length,
    completedCount: linked.size + unlinked.filter((a) => a.status === 'completed_plan').length,
    plannedTss: sessions.reduce((sum, { tss }) => sum + Number(tss || 0), 0)
  }
}

export async function getCalendarDataForUser(
  userId: string,
  startDate: Date,
  endDate: Date,
  options: {
    includeNutrition?: boolean
    includeGoals?: boolean
    includeThresholds?: boolean
    includePersonalBests?: boolean
  } = {}
) {
  const includeNutrition = options.includeNutrition ?? true
  const includeGoals = options.includeGoals ?? true
  const includeThresholds = options.includeThresholds ?? true
  const includePersonalBests = options.includePersonalBests ?? true

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      timezone: true,
      distanceUnits: true,
      weight: true,
      weightSourceMode: true,
      ftp: true,
      nutritionTrackingEnabled: true,
      dashboardSettings: true,
      sportSettings: { select: FUELING_SPORT_SETTINGS_SELECT }
    }
  })
  const timezone = user?.timezone ?? 'UTC'
  const nutritionEnabled = includeNutrition && (user?.nutritionTrackingEnabled ?? true)
  const today = getUserLocalDate(timezone)

  // Calendar grid dates are UTC calendar labels; interpret them as viewer-local days
  // so late-day workouts on the last visible grid date are not dropped from the fetch range.
  const calendarStart = new Date(
    Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), startDate.getUTCDate())
  )
  const calendarEnd = new Date(
    Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth(), endDate.getUTCDate())
  )
  const rangeStart = getStartOfLocalDateUTC(timezone, formatDateUTC(calendarStart, 'yyyy-MM-dd'))
  const rangeEnd = getEndOfLocalDateUTC(timezone, formatDateUTC(calendarEnd, 'yyyy-MM-dd'))

  // Days of goals, races and notes are stored in UTC at any hour, or as a local time, so fetch both
  // kinds of day.
  const lastUtcMoment = new Date(calendarEnd.getTime() + 24 * 60 * 60 * 1000 - 1)
  const goalWindow = {
    gte: rangeStart < calendarStart ? rangeStart : calendarStart,
    lte: rangeEnd > lastUtcMoment ? rangeEnd : lastUtcMoment
  }
  const firstDay = formatDateUTC(calendarStart)
  const lastDay = formatDateUTC(calendarEnd)

  const [
    nutrition,
    wellness,
    storedMetrics,
    workouts,
    plannedWorkouts,
    calendarNotes,
    goals,
    standaloneEvents,
    metricHistory,
    personalBests,
    nutritionSettings,
    effectiveWeight,
    raceSessions
  ] = await Promise.all([
    nutritionEnabled
      ? nutritionRepository.getForUser(userId, {
          startDate: calendarStart,
          endDate: calendarEnd,
          orderBy: { date: 'asc' },
          select: {
            id: true,
            date: true,
            calories: true,
            protein: true,
            carbs: true,
            fat: true,
            caloriesGoal: true,
            proteinGoal: true,
            carbsGoal: true,
            fatGoal: true,
            fuelingPlan: true,
            overallScore: true,
            isManualLock: true,
            endingGlycogenPercentage: true,
            endingFluidDeficit: true,
            waterMl: true,
            hydrationResetAt: true,
            breakfast: true,
            lunch: true,
            dinner: true,
            snacks: true
          }
        })
      : Promise.resolve([]),
    wellnessRepository
      .getForUser(userId, {
        startDate: calendarStart,
        endDate: calendarEnd,
        orderBy: { date: 'asc' },
        select: {
          id: true,
          date: true,
          hrv: true,
          restingHr: true,
          sleepQuality: true,
          sleepScore: true,
          sleepHours: true,
          sleepSecs: true,
          readiness: true,
          lastSource: true,
          recoveryScore: true,
          weight: true
        }
      })
      .then((rows) => applyMeasurementCorrections(userId, rows)),
    prisma.dailyMetric.findMany({
      where: {
        userId,
        date: {
          gte: calendarStart,
          lte: calendarEnd
        }
      },
      orderBy: { date: 'asc' },
      select: {
        date: true,
        hrv: true,
        restingHr: true,
        sleepScore: true,
        hoursSlept: true,
        recoveryScore: true
      }
    }),
    workoutRepository.getForUser(userId, {
      startDate: rangeStart,
      endDate: rangeEnd,
      orderBy: { date: 'asc' },
      select: {
        id: true,
        externalId: true,
        title: true,
        date: true,
        type: true,
        source: true,
        durationSec: true,
        distanceMeters: true,
        tss: true,
        manuallyEditedFields: true,
        tssEstimate: true,
        trainingLoad: true,
        hrLoad: true,
        trimp: true,
        intensity: true,
        averageHr: true,
        averageWatts: true,
        normalizedPower: true,
        weightedAvgWatts: true,
        kilojoules: true,
        ctl: true,
        atl: true,
        rpe: true,
        sessionRpe: true,
        feel: true,
        calories: true,
        avgTemp: true,
        elapsedTimeSec: true,
        deviceName: true,
        commute: true,
        isPrivate: true,
        gearId: true,
        plannedWorkoutId: true,
        plannedWorkout: {
          select: {
            completedWorkouts: { where: { isDuplicate: false }, select: { id: true } },
            id: true,
            date: true,
            title: true,
            durationSec: true,
            distanceMeters: true,
            tss: true,
            type: true,
            category: true,
            fuelingStrategy: true,
            startTime: true,
            structuredWorkout: true,
            completed: true,
            completionStatus: true,
            lastGenerationSettingsSnapshot: true,
            createdFromSettingsSnapshot: true
          }
        }
      }
    }),
    prisma.plannedWorkout.findMany({
      where: {
        userId,
        // Calendar days, unlike the instants of completed workouts.
        date: {
          gte: calendarStart,
          lte: calendarEnd
        },
        ...NOT_TEMPLATE_WHERE
      },
      orderBy: { date: 'asc' },
      select: {
        id: true,
        externalId: true,
        title: true,
        date: true,
        startTime: true,
        type: true,
        category: true,
        completed: true,
        completionStatus: true,
        durationSec: true,
        distanceMeters: true,
        tss: true,
        workIntensity: true,
        fuelingStrategy: true,
        structuredWorkout: true,
        lastGenerationSettingsSnapshot: true,
        createdFromSettingsSnapshot: true,
        completedWorkouts: { where: { isDuplicate: false }, select: { id: true }, take: 1 }
      }
    }),
    // Notes are stored on calendar days or with a time, so both kinds of bounds count.
    calendarNoteRepository.getForUser(userId, {
      startDate: goalWindow.gte,
      endDate: goalWindow.lte,
      orderBy: { startDate: 'asc' },
      select: {
        id: true,
        userId: true,
        externalId: true,
        source: true,
        startDate: true,
        endDate: true,
        rawJson: true,
        isWeeklyNote: true,
        title: true,
        description: true,
        category: true,
        type: true,
        createdAt: true,
        updatedAt: true
      }
    }),
    includeGoals
      ? prisma.goal.findMany({
          where: {
            userId,
            OR: [
              { targetDate: goalWindow },
              { eventDate: goalWindow },
              {
                events: {
                  some: {
                    userId,
                    date: { lte: goalWindow.lte },
                    OR: [{ date: { gte: goalWindow.gte } }, { endDate: { gte: goalWindow.gte } }]
                  }
                }
              }
            ]
          },
          include: {
            events: { where: { userId }, select: { title: true, date: true, endDate: true } }
          },
          orderBy: { targetDate: 'asc' }
        })
      : Promise.resolve([]),
    includeGoals
      ? prisma.event.findMany({
          where: {
            userId,
            goals: { none: {} },
            date: { lte: goalWindow.lte },
            OR: [{ date: { gte: calendarStart } }, { endDate: { gte: calendarStart } }]
          },
          select: {
            id: true,
            externalId: true,
            title: true,
            date: true,
            endDate: true,
            description: true,
            priority: true
          }
        })
      : Promise.resolve([]),
    includeThresholds
      ? prisma.metricHistory.findMany({
          where: {
            userId,
            date: { gte: rangeStart, lte: rangeEnd },
            type: { in: ['FTP', 'LTHR', 'MAX_HR', 'THRESHOLD_PACE', 'WEIGHT'] }
          },
          orderBy: { date: 'asc' }
        })
      : Promise.resolve([]),
    includePersonalBests
      ? prisma.personalBest.findMany({
          where: { userId, date: { gte: rangeStart, lte: rangeEnd } },
          orderBy: { date: 'asc' }
        })
      : Promise.resolve([]),
    nutritionEnabled ? getUserNutritionSettings(userId) : Promise.resolve(null),
    nutritionEnabled
      ? bodyMetricResolver.resolveEffectiveWeight(userId, {
          weight: user?.weight,
          weightSourceMode: user?.weightSourceMode,
          dashboardSettings: user?.dashboardSettings
        })
      : Promise.resolve(null),
    nutritionEnabled
      ? loadRaceSessions(userId, calendarStart, calendarEnd, timezone)
      : Promise.resolve([])
  ])
  const dailyMetrics = await withoutClearedMetrics(userId, storedMetrics)

  // Determine which planned-workout dates need an estimated fueling plan before running
  // the second parallel wave (stream presence, metabolic states, and batched fueling plans).
  const nutritionByDate = new Map<string, any>()
  const existingNutritionByKey = new Map<string, any>()
  for (const n of nutrition) {
    if (!n) continue
    existingNutritionByKey.set(n.date.toISOString().split('T')[0] as string, n)
  }

  const missingPlanDateKeys: string[] = []
  if (nutritionEnabled) {
    const sessionDateKeys = [...plannedWorkouts, ...raceSessions].map(
      (p) => p.date.toISOString().split('T')[0] ?? ''
    )
    // A day with a record but no plan, such as a rest day first logged in chat, needs targets too
    for (const dateKey of new Set([...sessionDateKeys, ...existingNutritionByKey.keys()])) {
      if (!dateKey) continue
      const existing = existingNutritionByKey.get(dateKey)
      // As in the nutrition detail, which also estimates for a stored plan without windows
      if (!existing || (!existing.fuelingPlan?.windows?.length && !existing.isManualLock)) {
        missingPlanDateKeys.push(dateKey)
      }
    }
    missingPlanDateKeys.sort()
  }

  const missingRangeStart =
    missingPlanDateKeys.length > 0 ? new Date(`${missingPlanDateKeys[0]}T00:00:00Z`) : null
  const missingRangeEnd =
    missingPlanDateKeys.length > 0
      ? new Date(`${missingPlanDateKeys[missingPlanDateKeys.length - 1]}T00:00:00Z`)
      : null

  // CW-379: evaluate "has usable stream data" across both stream tables in SQL.
  const [workoutsWithStreams, metabolicStates, estimatedPlansByDate] = await Promise.all([
    workoutStreamRepository.findManyByWorkoutIds(
      workouts.map((w) => w.id),
      { fields: [] }
    ),
    nutritionEnabled
      ? metabolicService.getMetabolicStatesForRange(userId, calendarStart, calendarEnd, {
          timezone,
          settings: nutritionSettings,
          user,
          weightKg: effectiveWeight?.value || 75,
          nutrition,
          workouts,
          plannedWorkouts
        })
      : Promise.resolve(new Map<string, { startingGlycogen: number; startingFluid: number }>()),
    nutritionEnabled && missingRangeStart && missingRangeEnd
      ? metabolicService.calculateFuelingPlansForRange(userId, missingRangeStart, missingRangeEnd, {
          persist: false,
          preloaded: {
            timezone,
            settings: nutritionSettings,
            user,
            weightKg: effectiveWeight?.value || 75,
            nutrition,
            workouts,
            plannedWorkouts
          }
        })
      : Promise.resolve(
          new Map<string, { success: boolean; skipped: boolean; reason?: string; plan: any }>()
        )
  ])

  if (nutritionEnabled) {
    for (const n of nutrition) {
      if (!n) continue
      const dateKey = n.date.toISOString().split('T')[0] as string
      const state = metabolicStates.get(dateKey) || { startingGlycogen: 85, startingFluid: 0 }
      const fuelingPlan = getJsonObject(n.fuelingPlan)

      nutritionByDate.set(dateKey, {
        ...applyCanonicalNutritionTargets({
          ...n,
          fuelingPlan: fuelingPlan as {
            dailyTotals?: {
              calories?: number | null
              carbs?: number | null
              protein?: number | null
              fat?: number | null
            } | null
          } | null
        }),
        startingGlycogen: state.startingGlycogen,
        startingFluid: state.startingFluid
      })
    }

    for (const dateKey of missingPlanDateKeys) {
      const existing = nutritionByDate.get(dateKey)
      const planResult = estimatedPlansByDate.get(dateKey)
      const estimate = planResult?.plan as any
      if (!estimate) continue

      nutritionByDate.set(dateKey, {
        ...existing,
        calories: existing?.calories ?? 0,
        protein: existing?.protein ?? 0,
        carbs: existing?.carbs ?? 0,
        fat: existing?.fat ?? 0,
        caloriesGoal: estimate.dailyTotals.calories,
        proteinGoal: estimate.dailyTotals.protein,
        carbsGoal: estimate.dailyTotals.carbs,
        fatGoal: estimate.dailyTotals.fat,
        fuelingPlan: estimate,
        isEstimate: !existing,
        isEstimateGoal: !!existing,
        overallScore: existing?.overallScore
      })
    }
  }

  const [histories, sleepHistories, scale] = await Promise.all([
    getReadinessHistories(wellness),
    getSleepHistories(wellness),
    wellness.some((w) => w.readiness != null && w.readiness <= 10)
      ? getReadinessScale(userId)
      : null
  ])
  const readinessByDate = new Map<string, number | null>()
  const wellnessByDate = new Map<string, any>()
  for (const d of dailyMetrics) {
    const dateKey = d.date.toISOString().split('T')[0] ?? ''
    wellnessByDate.set(dateKey, {
      hrv: d.hrv,
      restingHr: d.restingHr,
      sleepScore: d.sleepScore,
      hoursSlept: toSleepHours(d.hoursSlept, null),
      recoveryScore: d.recoveryScore,
      weight: null
    })
  }
  for (const w of wellness) {
    const dateKey = w.date.toISOString().split('T')[0] ?? ''
    const existing = wellnessByDate.get(dateKey) || {}
    readinessByDate.set(dateKey, getReadinessScore({ ...w, history: histories.get(w.id) }, scale))
    wellnessByDate.set(dateKey, {
      hrv: w.hrv ?? existing.hrv,
      restingHr: w.restingHr ?? existing.restingHr,
      sleepScore: w.sleepScore ?? sleepQualityPercent(w.sleepQuality) ?? existing.sleepScore,
      hoursSlept:
        recordedSleepHours({ ...w, history: sleepHistories.get(w.id) }) ?? existing.hoursSlept,
      recoveryScore: w.recoveryScore ?? existing.recoveryScore,
      weight: w.weight ?? existing.weight
    })
  }

  const sameDayLinks = new Set<string>()
  const recordings = workouts.map((w) => {
    const linkedPlan = (w as any).plannedWorkout
    const dateKey = getTimestampDateKey(w.date, timezone)
    if (linkedPlan && formatDateUTC(linkedPlan.date) === dateKey) sameDayLinks.add(linkedPlan.id)
    return { w, dateKey, linkedPlan }
  })
  const activitiesByDate = new Map<string, any[]>()

  // Intervals.icu imports a race as both a plan and an event. Once it is done, the plan is hidden
  // behind the workout, and the event stays.
  const plannedEntries = new Set(
    plannedWorkouts
      .filter((p) => p.externalId && !sameDayLinks.has(p.id))
      .map((p) => p.date.toISOString().slice(0, 10) + '/' + p.externalId)
  )
  for (const event of standaloneEvents) {
    for (const dateKey of eventDays(event)) {
      if (dateKey < firstDay || dateKey > lastDay) continue
      if (event.externalId && plannedEntries.has(dateKey + '/' + event.externalId)) continue
      if (!activitiesByDate.has(dateKey)) activitiesByDate.set(dateKey, [])
      activitiesByDate.get(dateKey)!.push({
        id: event.id,
        type: 'Event',
        source: 'event',
        title: event.title,
        description: event.description,
        priority: event.priority,
        date: `${dateKey}T00:00:00.000Z`,
        status: 'active'
      })
    }
  }
  for (const g of goals) {
    const goalDate = g.eventDate || g.targetDate
    const goalDay = goalDate ? formatStoredDay(goalDate, timezone) : null
    const goalDays = new Set(goalDay ? [goalDay] : [])
    const racesByDay = new Map<string, string[]>()
    if (goalDay) racesByDay.set(goalDay, [])
    for (const event of g.events ?? []) {
      const days = eventDays(event)
      const mainRace = goalDay && days.includes(goalDay)
      for (const day of days) {
        if (mainRace) goalDays.add(day)
        if (!racesByDay.has(day)) racesByDay.set(day, [])
        racesByDay.get(day)!.push(event.title)
      }
    }
    for (const [dateKey, races] of racesByDay) {
      if (dateKey < firstDay || dateKey > lastDay) continue
      // Keep one marker per goal, but name every race on a shared day.
      const titles = goalDays.has(dateKey) ? [g.title] : []
      if (!titles.length || races.length > 1) titles.push(...races)
      const title = [...new Set(titles)].join(' · ')
      if (!activitiesByDate.has(dateKey)) activitiesByDate.set(dateKey, [])
      const existing = activitiesByDate.get(dateKey)!
      if (existing.some((a: any) => a.id === g.id && a.source === 'goal')) continue
      existing.push({
        id: g.id,
        title,
        date: `${dateKey}T00:00:00.000Z`,
        type: 'Goal',
        source: 'goal',
        status: g.status === 'ACTIVE' ? 'active' : 'completed',
        priority: g.priority,
        metric: g.metric,
        targetValue: g.targetValue,
        description: g.description
      })
    }
  }

  // From a workout they carry its start time, which can be midnight UTC. Others have a day or a time.
  const milestoneDateKey = (milestone: { date: Date; workoutId: string | null }) =>
    milestone.workoutId
      ? getTimestampDateKey(milestone.date, timezone)
      : formatStoredDay(milestone.date, timezone)

  for (const m of metricHistory) {
    const dateKey = milestoneDateKey(m)
    if (!activitiesByDate.has(dateKey)) activitiesByDate.set(dateKey, [])
    const existing = activitiesByDate.get(dateKey)!
    if (
      existing.some(
        (a: any) =>
          a.source === 'threshold' &&
          (a.id === m.id || (a.metric === m.type && a.value === m.value))
      )
    ) {
      continue
    }

    const displayType = m.type
      .split('_')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
      .join(' ')
      .replace('Ftp', 'FTP')
      .replace('Lthr', 'LTHR')
      .replace('Hr', 'HR')

    let formattedValue = m.value.toString()
    let formattedOldValue = m.oldValue?.toString()
    let unit = ''
    if (m.type === 'THRESHOLD_PACE') {
      formattedValue = formatPromptPace(m.value, user?.distanceUnits)
      if (m.oldValue != null) formattedOldValue = formatPromptPace(m.oldValue, user?.distanceUnits)
    } else if (m.type.includes('HR')) {
      unit = ' bpm'
    } else if (m.type === 'FTP') {
      unit = 'W'
    }

    const metricLabel = m.sportProfileName ? `${m.sportProfileName} ${displayType}` : displayType
    let title = `${metricLabel}: ${formattedValue}${unit}`
    if (m.oldValue !== null && formattedOldValue) {
      title = `${metricLabel}: ${formattedOldValue} → ${formattedValue}${unit}`
    }

    existing.push({
      id: m.id,
      title,
      date: `${dateKey}T00:00:00.000Z`,
      type: 'Threshold',
      source: 'threshold',
      status: 'completed',
      metric: m.type,
      value: m.value,
      oldValue: m.oldValue,
      sportProfileName: m.sportProfileName || undefined,
      description: m.notes
    })
  }

  for (const pb of withSportRecordTypes(personalBests)) {
    const dateKey = milestoneDateKey(pb)
    if (!activitiesByDate.has(dateKey)) activitiesByDate.set(dateKey, [])
    const existing = activitiesByDate.get(dateKey)!
    if (
      existing.some(
        (a: any) =>
          a.source === 'pb' && (a.id === pb.id || (a.metric === pb.type && a.value === pb.value))
      )
    ) {
      continue
    }

    const sportRecord = parseSportRecordType(pb.type)
    let displayType = (sportRecord?.baseType ?? pb.type)
      .split('_')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
      .join(' ')
    if (sportRecord) {
      if (sportRecord.baseType.startsWith('POWER_'))
        displayType = `${sportRecord.baseType.replace('POWER_', '')} Power`
      if (sportRecord.sport === 'RUN') displayType = `Running ${displayType}`
      if (sportRecord.sport === 'OTHER') displayType = `Other Sports ${displayType}`
    } else if (pb.type.startsWith('RUN_')) displayType = `${pb.type.replace('RUN_', '')} Run`

    let displayValue = `${pb.value}${pb.unit}`
    if (pb.type.startsWith('RUN_') && pb.unit.toLowerCase() === 's') {
      const total = Math.floor(pb.value)
      const min = Math.floor(total / 60)
      const sec = total % 60
      displayValue = `${min}:${sec.toString().padStart(2, '0')}`
    }

    existing.push({
      id: pb.id,
      title: `${displayType} (${displayValue})`,
      date: `${dateKey}T00:00:00.000Z`,
      type: 'PB',
      source: 'pb',
      status: 'completed',
      metric: pb.type,
      value: pb.value,
      unit: pb.unit,
      description: pb.notes
    })
  }

  for (const { w, dateKey, linkedPlan } of recordings) {
    if (!activitiesByDate.has(dateKey)) activitiesByDate.set(dateKey, [])
    activitiesByDate.get(dateKey)!.push({
      id: w.id,
      externalId: w.externalId,
      title: w.title,
      date: w.date.toISOString(),
      type: w.type || 'Activity',
      source: 'completed',
      status: 'completed',
      duration: w.durationSec,
      durationSec: w.durationSec,
      distance: w.distanceMeters,
      tss: w.tss,
      ...(w.tss === 0 && { tssEdited: hasEditedTss(w) }),
      trainingLoad: w.trainingLoad,
      hrLoad: w.hrLoad,
      trimp: w.trimp,
      intensity: w.intensity,
      averageHr: w.averageHr,
      averageWatts: w.averageWatts,
      normalizedPower: w.normalizedPower,
      weightedAvgWatts: w.weightedAvgWatts,
      kilojoules: w.kilojoules,
      ctl: w.ctl,
      atl: w.atl,
      rpe: w.rpe,
      sessionRpe: w.sessionRpe,
      feel: w.feel,
      calories: w.calories,
      elapsedTime: w.elapsedTimeSec,
      deviceName: w.deviceName,
      commute: w.commute,
      isPrivate: w.isPrivate,
      gearId: w.gearId,
      hasStreams: workoutsWithStreams.has(w.id),
      plannedWorkoutId: w.plannedWorkoutId,
      fuelingStrategy: linkedPlan?.fuelingStrategy,
      sharesPlan: (linkedPlan?.completedWorkouts?.length ?? 0) > 1,
      linkedPlannedWorkout: linkedPlan
        ? {
            id: linkedPlan.id,
            date: linkedPlan.date.toISOString(),
            title: linkedPlan.title,
            duration: linkedPlan.durationSec,
            distance: linkedPlan.distanceMeters,
            durationSec: linkedPlan.durationSec,
            tss: linkedPlan.tss,
            type: linkedPlan.type,
            category: linkedPlan.category,
            structuredWorkout: linkedPlan.structuredWorkout,
            // What its targets were written for, as on a plan of its own
            completed: linkedPlan.completed,
            completionStatus: linkedPlan.completionStatus,
            lastGenerationSettingsSnapshot: linkedPlan.lastGenerationSettingsSnapshot,
            createdFromSettingsSnapshot: linkedPlan.createdFromSettingsSnapshot
          }
        : null,
      originalId: w.id
    })
  }

  for (const p of plannedWorkouts) {
    if (sameDayLinks.has(p.id)) continue
    let status = 'planned'
    // The workout that completed it can lie outside the days shown.
    const isDoneElsewhere = Boolean(p.completedWorkouts?.length)
    const isCompleted = p.completed || isDoneElsewhere
    if (isCompleted) status = 'completed_plan'
    const workoutDate = new Date(p.date)
    workoutDate.setUTCHours(0, 0, 0, 0)
    const planDate = new Date(p.date)
    planDate.setUTCHours(0, 0, 0, 0)
    if (isPlannedNote(p)) {
      // Nothing to do or to miss.
      status = 'note'
    } else if (!isCompleted && p.completionStatus === 'SKIPPED') {
      status = 'skipped'
    } else if (!isCompleted && planDate < today) {
      status = p.type === 'Rest' ? 'completed_plan' : 'missed'
    }
    const dateKey = p.date.toISOString().split('T')[0] ?? ''
    if (!activitiesByDate.has(dateKey)) activitiesByDate.set(dateKey, [])
    activitiesByDate.get(dateKey)!.push({
      id: p.id,
      title: p.title,
      date: workoutDate.toISOString(),
      startTime: p.startTime,
      type: p.type || 'Workout',
      source: 'planned',
      status,
      isDoneElsewhere,
      completionStatus: p.completionStatus,
      duration: p.durationSec || 0,
      durationSec: p.durationSec || 0,
      distance: p.distanceMeters,
      tss: p.tss,
      intensity: p.workIntensity,
      fuelingStrategy: p.fuelingStrategy,
      plannedDuration: p.durationSec,
      plannedDistance: p.distanceMeters,
      plannedTss: p.tss,
      structuredWorkout: p.structuredWorkout,
      lastGenerationSettingsSnapshot: p.lastGenerationSettingsSnapshot,
      createdFromSettingsSnapshot: p.createdFromSettingsSnapshot
    })
  }

  for (const n of calendarNotes) {
    const displayEndDate = getCalendarNoteDisplayEndDate(n)
    const dateKey = n.startDate.toISOString().split('T')[0] ?? ''
    if (!activitiesByDate.has(dateKey)) activitiesByDate.set(dateKey, [])
    activitiesByDate.get(dateKey)!.push({
      id: n.id,
      title: n.title,
      date: n.startDate.toISOString(),
      endDate: n.endDate?.toISOString(),
      displayEndDate: displayEndDate?.toISOString() || null,
      isWeeklyNote: n.isWeeklyNote,
      type: n.type || 'Note',
      category: n.category,
      source: 'note',
      status: 'note',
      description: n.description
    })
  }

  const allDates = new Set([...wellnessByDate.keys(), ...nutritionByDate.keys()])
  for (const dateKey of allDates) {
    if (!activitiesByDate.has(dateKey)) {
      const date = new Date(dateKey)
      activitiesByDate.set(dateKey, [
        {
          id: dateKey,
          title: 'Wellness',
          date: date.toISOString(),
          type: 'wellness',
          source: 'wellness',
          status: 'completed'
        }
      ])
    }
  }

  const activities: any[] = []
  const daySummaries: Record<string, any> = {}
  // A linked plan counts on its own day, also when its activity was moved to another one.
  const linkedByPlanDay = new Map<string, any[]>()
  for (const activity of [...activitiesByDate.values()].flat()) {
    const planDay = activity.linkedPlannedWorkout?.date.slice(0, 10)
    if (!planDay || planDay < firstDay || planDay > lastDay) continue
    linkedByPlanDay.set(planDay, [...(linkedByPlanDay.get(planDay) ?? []), activity])
    if (!activitiesByDate.has(planDay)) activitiesByDate.set(planDay, [])
  }
  for (const [dateKey, dateActivities] of activitiesByDate.entries()) {
    activities.push(...dateActivities.map((item) => ({ ...item, dateKey })))
    const sessions = countPlannedSessions([
      ...dateActivities.filter((a) => a.source !== 'completed'),
      ...(linkedByPlanDay.get(dateKey) ?? [])
    ])
    const completed = dateActivities.filter(
      (a) =>
        a.source === 'completed' ||
        (a.source === 'planned' &&
          a.status === 'completed_plan' &&
          a.type !== 'Rest' &&
          !a.isDoneElsewhere)
    )
    const readinessScore =
      readinessByDate.get(dateKey) ?? wellnessByDate.get(dateKey)?.recoveryScore ?? null
    daySummaries[dateKey] = {
      readinessScore,
      readinessStatus: getReadinessStatus(readinessScore).toLowerCase(),
      ...sessions,
      completedTss: completed.reduce((sum, item) => sum + getTssLoad(item), 0)
    }
  }

  return {
    activities,
    nutritionByDate: Object.fromEntries(nutritionByDate),
    wellnessByDate: Object.fromEntries(wellnessByDate),
    daySummaries
  }
}
