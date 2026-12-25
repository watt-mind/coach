import { prisma } from './db'
import { athleteEditedFields } from './wellness-edits'
import { userRepository } from './repositories/userRepository'
import { sportSettingsRepository } from './repositories/sportSettingsRepository'
import { calculatePowerZones, calculateHrZones, calculatePaceZones } from './zones'
import { resolveZonesForUpdate } from './sport-zone-update'
import { roundToTwoDecimals } from './number'
import { metabolicService } from './services/metabolicService'
import { getUserLocalDate, getUserTimezone } from './date'
import { isNutritionTrackingEnabled } from './nutrition/feature'
import { refreshStoredFuelingPlans, upcomingFuelingDays } from './nutrition/refresh-stored-fueling'

/** Whether the pace zones can be rebuilt: there are none, or they match the old pace. */
function hasCalculatedPaceZones(profile: { paceZones?: unknown; thresholdPace?: number | null }) {
  const stored = profile.paceZones
  if (!Array.isArray(stored) || stored.length === 0) return true
  const calculated = calculatePaceZones(profile.thresholdPace ?? null)
  return (
    stored.length === calculated.length &&
    stored.every(
      (zone: any, i) =>
        Math.abs(Number(zone?.min) - calculated[i]!.min) < 0.05 &&
        Math.abs(Number(zone?.max) - calculated[i]!.max) < 0.05
    )
  )
}

export const athleteMetricsService = {
  /**
   * Update athlete metrics (FTP, Weight, Max HR) and automatically recalculate zones.
   * Updates both the global User record and the Default Sport Profile.
   */
  async updateMetrics(
    userId: string,
    metrics: {
      ftp?: number | null
      weight?: number | null
      maxHr?: number | null
      lthr?: number | null
      date?: Date
    },
    options: { sportType?: string; weightUpdateSource?: 'manual' | 'sync' } = {}
  ) {
    const { sportType, weightUpdateSource = 'manual' } = options
    const user = await userRepository.getById(userId)
    if (!user) throw new Error('User not found')

    // The wellness day of the weight: the given one, or the athlete's own today.
    const getWeightDay = async () => {
      if (!metrics.date) return getUserLocalDate(await getUserTimezone(userId))
      const day = new Date(metrics.date)
      day.setUTCHours(0, 0, 0, 0)
      return day
    }

    // A sync must not replace a weight the athlete corrected for that day.
    if (weightUpdateSource === 'sync' && metrics.weight != null) {
      const day = await getWeightDay()
      const stored = await prisma.wellness.findUnique({
        where: { userId_date: { userId, date: day } },
        select: { weight: true, history: true }
      })
      if (athleteEditedFields(stored?.history).has('weight')) {
        metrics = { ...metrics, weight: stored?.weight ?? undefined }
      }
    }

    const userUpdateData: any = {}
    const sportUpdateData: any = {}
    const effectiveMetrics = { ...metrics }
    const shouldSkipProfileWeightUpdate =
      weightUpdateSource === 'sync' && user.weightSourceMode === 'PROFILE_LOCK'

    // 1. Prepare User Update (Basic/Global fields)
    if (metrics.ftp !== undefined) userUpdateData.ftp = metrics.ftp
    if (!shouldSkipProfileWeightUpdate && metrics.weight !== undefined && metrics.weight !== null)
      userUpdateData.weight = roundToTwoDecimals(metrics.weight)
    else if (!shouldSkipProfileWeightUpdate && metrics.weight !== undefined)
      userUpdateData.weight = metrics.weight
    if (metrics.maxHr !== undefined) userUpdateData.maxHr = metrics.maxHr
    if (metrics.lthr !== undefined) userUpdateData.lthr = metrics.lthr

    if (shouldSkipProfileWeightUpdate) {
      effectiveMetrics.weight = undefined
    }

    // 2. Prepare Sport Profile Update (for Default profile)
    if (metrics.ftp !== undefined) sportUpdateData.ftp = metrics.ftp
    if (metrics.maxHr !== undefined) sportUpdateData.maxHr = metrics.maxHr
    if (metrics.lthr !== undefined) sportUpdateData.lthr = metrics.lthr

    // 3. Recalculate Zones
    // Only a changed threshold rebuilds calculated zones; custom zones are kept.
    const thresholds = {
      ftp: metrics.ftp ?? undefined,
      lthr: metrics.lthr ?? undefined,
      maxHr: metrics.maxHr ?? undefined
    }
    const withZones = (profile: any) => {
      const zones = resolveZonesForUpdate(profile, thresholds)
      return {
        ...sportUpdateData,
        ...(zones.powerZones ? { powerZones: zones.powerZones } : {}),
        ...(zones.hrZones ? { hrZones: zones.hrZones } : {})
      }
    }
    const ftp = metrics.ftp ?? user.ftp
    const maxHr = metrics.maxHr ?? user.maxHr
    const lthr = metrics.lthr ?? user.lthr

    // 4. Persist Updates
    const oldMetrics = await prisma.user.findUnique({
      where: { id: userId },
      select: { ftp: true, lthr: true, maxHr: true }
    })

    const updatedUser =
      Object.keys(userUpdateData).length > 0
        ? await prisma.user.update({
            where: { id: userId },
            data: userUpdateData
          })
        : user

    // NEW: Log manual updates to MetricHistory
    const logs: any[] = []
    if (metrics.ftp !== undefined && metrics.ftp !== oldMetrics?.ftp) {
      logs.push({
        userId,
        type: 'FTP',
        value: metrics.ftp || 0,
        oldValue: oldMetrics?.ftp,
        source: 'MANUAL',
        date: new Date()
      })
    }
    if (metrics.lthr !== undefined && metrics.lthr !== oldMetrics?.lthr) {
      logs.push({
        userId,
        type: 'LTHR',
        value: metrics.lthr || 0,
        oldValue: oldMetrics?.lthr,
        source: 'MANUAL',
        date: new Date()
      })
    }
    if (metrics.maxHr !== undefined && metrics.maxHr !== oldMetrics?.maxHr) {
      logs.push({
        userId,
        type: 'MAX_HR',
        value: metrics.maxHr || 0,
        oldValue: oldMetrics?.maxHr,
        source: 'MANUAL',
        date: new Date()
      })
    }
    if (logs.length > 0) {
      await prisma.metricHistory.createMany({ data: logs })
    }

    // Update Specific Sport Profile if sportType provided
    if (sportType) {
      const specificProfile = await sportSettingsRepository.getForActivityType(userId, sportType)
      if (specificProfile) {
        await prisma.sportSettings.update({
          where: { id: specificProfile.id },
          data: withZones(specificProfile)
        })
      }
    }

    // Update Default Sport Profile
    const defaultProfile = await sportSettingsRepository.getDefault(userId)
    if (defaultProfile) {
      const defaultUpdateData = withZones(defaultProfile)
      // A new Default profile starts without zones
      if (!defaultProfile.powerZones?.length && ftp) {
        defaultUpdateData.powerZones = calculatePowerZones(ftp)
      }
      if (!defaultProfile.hrZones?.length && (maxHr || lthr)) {
        defaultUpdateData.hrZones = calculateHrZones(lthr || Math.round(maxHr! * 0.9), maxHr)
      }
      await prisma.sportSettings.update({
        where: { id: defaultProfile.id },
        data: defaultUpdateData
      })
    }

    // 5. Weight History
    if (metrics.weight !== undefined && metrics.weight !== null) {
      const dateOnly = await getWeightDay()
      const roundedWeight = roundToTwoDecimals(metrics.weight)

      try {
        await prisma.wellness.upsert({
          where: { userId_date: { userId, date: dateOnly } },
          create: { userId, date: dateOnly, weight: roundedWeight },
          update: { weight: roundedWeight }
        })
      } catch (e) {
        console.error(`[MetricsService] Failed to log weight history:`, e)
      }
    }

    // 6. Sync Goal Progress
    await this.syncGoalProgress(userId, effectiveMetrics)

    // NEW: Resolve threshold recommendations if metrics were updated
    if (metrics.ftp !== undefined || metrics.lthr !== undefined || metrics.maxHr !== undefined) {
      await this.resolveThresholdRecommendations(userId, metrics)
    }

    // 7. REACTIVE: Update metabolic plan synchronously
    // If weight or FTP changed, the whole fueling plan needs updating
    if (effectiveMetrics.weight !== undefined || effectiveMetrics.ftp !== undefined) {
      try {
        if (await isNutritionTrackingEnabled(userId)) {
          const timezone = await getUserTimezone(userId)
          const today = getUserLocalDate(timezone)
          await metabolicService.calculateFuelingPlanForDate(userId, today, { persist: true })
          // A sync sends the same values again and again, so the days ahead only follow a change
          const hasChanged =
            updatedUser.weight !== user.weight ||
            (metrics.ftp !== undefined && metrics.ftp !== user.ftp)
          if (hasChanged) {
            await refreshStoredFuelingPlans(userId, upcomingFuelingDays(today, 1), 'MetricsService')
          }
        }
      } catch (err) {
        console.error('[MetricsService] Failed to update metabolic plan:', err)
      }
    }

    return updatedUser
  },

  /**
   * Mark active threshold recommendations as completed if the user has updated their metrics.
   */
  async resolveThresholdRecommendations(
    userId: string,
    metrics: {
      ftp?: number | null
      lthr?: number | null
      maxHr?: number | null
      thresholdPace?: number | null
    }
  ) {
    const metricsToResolve = []
    if (metrics.ftp !== undefined) metricsToResolve.push('FTP')
    if (metrics.lthr !== undefined) metricsToResolve.push('LTHR')
    if (metrics.maxHr !== undefined) metricsToResolve.push('MAX_HR')
    if (metrics.thresholdPace !== undefined) metricsToResolve.push('THRESHOLD_PACE')

    if (metricsToResolve.length === 0) return

    await prisma.recommendation.updateMany({
      where: {
        userId,
        metric: { in: metricsToResolve },
        status: 'ACTIVE',
        sourceType: 'workout'
      },
      data: {
        status: 'COMPLETED',
        completedAt: new Date()
      }
    })
  },

  /**
   * Apply a completed threshold recommendation to the athlete profile.
   * Threshold recommendations are generated from workouts, but the user action
   * that marks them complete is what should promote the detected value into
   * active profile settings.
   */
  async applyThresholdRecommendation(recommendation: {
    userId: string
    sourceType: string
    metric: string
    history?: unknown
  }) {
    if (recommendation.sourceType !== 'workout') return false

    const metric = recommendation.metric
    if (!['FTP', 'LTHR', 'MAX_HR', 'THRESHOLD_PACE'].includes(metric)) return false

    const history = recommendation.history as
      | {
          newValue?: unknown
          workoutId?: unknown
          sportName?: unknown
        }
      | null
      | undefined
    const newValue = Number(history?.newValue)
    if (!Number.isFinite(newValue) || newValue <= 0) return false

    const [user, workout] = await Promise.all([
      prisma.user.findUnique({
        where: { id: recommendation.userId },
        select: { id: true, ftp: true, lthr: true, maxHr: true }
      }),
      typeof history?.workoutId === 'string'
        ? prisma.workout.findUnique({
            where: { id: history.workoutId },
            select: { type: true }
          })
        : null
    ])

    if (!user) throw new Error('User not found')

    const userUpdateData: any = {}
    const sportUpdateData: any = {}

    if (metric === 'FTP') {
      userUpdateData.ftp = Math.round(newValue)
      sportUpdateData.ftp = Math.round(newValue)
    } else if (metric === 'LTHR') {
      userUpdateData.lthr = Math.round(newValue)
      sportUpdateData.lthr = Math.round(newValue)
    } else if (metric === 'MAX_HR') {
      userUpdateData.maxHr = Math.round(newValue)
      sportUpdateData.maxHr = Math.round(newValue)
    } else if (metric === 'THRESHOLD_PACE') {
      // Recommendations carry s/km; sport settings store m/s.
      const speed = 1000 / newValue
      sportUpdateData.thresholdPace = speed
    }

    if (Object.keys(userUpdateData).length > 0) {
      await prisma.user.update({
        where: { id: recommendation.userId },
        data: userUpdateData
      })
    }

    const profilesToUpdate = new Map<string, any>()
    const defaultProfile = await sportSettingsRepository.getDefault(recommendation.userId)
    if (defaultProfile) profilesToUpdate.set(defaultProfile.id, defaultProfile)

    if (workout?.type) {
      const sportProfile = await sportSettingsRepository.getForActivityType(
        recommendation.userId,
        workout.type
      )
      if (sportProfile) profilesToUpdate.set(sportProfile.id, sportProfile)
    }

    if (typeof history?.sportName === 'string' && history.sportName.trim()) {
      const sportProfiles = await prisma.sportSettings.findMany({
        where: {
          userId: recommendation.userId,
          name: history.sportName.trim()
        }
      })
      for (const profile of sportProfiles) profilesToUpdate.set(profile.id, profile)
    }

    for (const profile of profilesToUpdate.values()) {
      // Calculated zones follow the new threshold; custom zones are kept. HR zones depend on
      // the other threshold too, which a profile may leave to the athlete's own.
      const current =
        metric === 'FTP'
          ? profile
          : { ...profile, lthr: profile.lthr ?? user.lthr, maxHr: profile.maxHr ?? user.maxHr }
      const zones = resolveZonesForUpdate(current, sportUpdateData)
      const data = {
        ...sportUpdateData,
        ...(zones.powerZones ? { powerZones: zones.powerZones } : {}),
        ...(zones.hrZones ? { hrZones: zones.hrZones } : {})
      }
      if (metric === 'THRESHOLD_PACE' && hasCalculatedPaceZones(profile)) {
        data.paceZones = calculatePaceZones(data.thresholdPace)
      }

      await prisma.sportSettings.update({
        where: { id: profile.id },
        data
      })
    }

    if (metric === 'FTP') {
      await this.syncGoalProgress(recommendation.userId, { ftp: Math.round(newValue) })
    }

    return true
  },

  /**
   * Sync progress for active goals based on updated metrics.
   */
  async syncGoalProgress(
    userId: string,
    metrics: {
      ftp?: number | null
      weight?: number | null
    }
  ) {
    const activeGoals = await prisma.goal.findMany({
      where: {
        userId,
        status: 'ACTIVE'
      }
    })

    for (const goal of activeGoals) {
      const updateData: any = {}

      // Update Weight Goals
      if (
        (goal.metric === 'weight_kg' || goal.type === 'BODY_COMPOSITION') &&
        metrics.weight !== undefined &&
        metrics.weight !== null
      ) {
        updateData.currentValue = roundToTwoDecimals(metrics.weight)
      }

      // Update FTP Goals
      if (
        (goal.metric === 'FTP (Watts)' || goal.title?.toLowerCase().includes('ftp')) &&
        metrics.ftp !== undefined &&
        metrics.ftp !== null
      ) {
        updateData.currentValue = metrics.ftp
      }

      if (Object.keys(updateData).length > 0) {
        await prisma.goal.update({
          where: { id: goal.id },
          data: updateData
        })
      }
    }
  },

  /**
   * Get the current effective zones for an athlete from the Default profile.
   */
  async getCurrentZones(userId: string) {
    const defaultProfile = await sportSettingsRepository.getDefault(userId)
    if (!defaultProfile) {
      // Fallback to legacy User zones if default profile somehow missing
      const user = await userRepository.getById(userId)
      return {
        power: user?.powerZones || [],
        hr: user?.hrZones || []
      }
    }

    return {
      power: defaultProfile.powerZones || [],
      hr: defaultProfile.hrZones || []
    }
  }
}
