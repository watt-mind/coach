import type { Prisma, User } from '@prisma/client'
import { prisma } from './db'
import { athleteEditedFields } from './wellness-edits'
import { userRepository } from './repositories/userRepository'
import { wellnessRepository } from './repositories/wellnessRepository'
import { sportSettingsRepository } from './repositories/sportSettingsRepository'
import {
  findThresholdTarget,
  isFromOtherSport,
  readStoredThreshold,
  THRESHOLD_FIELDS
} from './threshold-target'
import { indoorFtpFor, isIndoorRide } from '../../shared/indoor-ftp'
import { findSportProfile, thresholdProfile } from '../../shared/sport-family'
import { scheduleFirstPowerLoads } from './first-power-loads'
import { canDetectFtp } from './workout-ftp'
import { calculatePowerZones, calculateHrZones } from './zones'
import { resolveZoneConfiguration, resolveZonesForUpdate } from './sport-zone-update'
import { roundToTwoDecimals } from './number'
import { getGoalLiveMetric } from '../../shared/goal-current-value'
import { bodyMetricResolver } from './services/bodyMetricResolver'
import { bodyMeasurementRepository } from './repositories/bodyMeasurementRepository'
import { applyMeasurementCorrections } from './services/bodyMeasurementService'
import { metabolicService } from './services/metabolicService'
import { getUserLocalDate, getUserTimezone } from './date'
import { isNutritionTrackingEnabled } from './nutrition/feature'
import { refreshStoredFuelingPlans, upcomingFuelingDays } from './nutrition/refresh-stored-fueling'

const NOT_LOCKED = { weightSourceMode: { not: 'PROFILE_LOCK' } }

function isMissingRow(error: unknown) {
  return (error as { code?: string }).code === 'P2025'
}

/**
 * The weight that counts for a day a provider sent `weight` for: what the athlete entered there,
 * or made of it in Measurements.
 */
async function resolveSyncedWeight(userId: string, day: Date, weight: number) {
  const stored = await prisma.wellness.findUnique({
    where: { userId_date: { userId, date: day } },
    select: { id: true, date: true, weight: true, history: true }
  })
  if (!stored) return weight
  if (athleteEditedFields(stored.history, stored).has('weight')) return stored.weight ?? undefined
  const [shown] = await applyMeasurementCorrections(userId, [
    { id: stored.id, date: stored.date, weight }
  ])
  return shown!.weight ?? undefined
}

/** A threshold recommendation that must not be applied; the message is for the athlete. */
export class ThresholdConflictError extends Error {}

/** Whether indoor rides are now ridden with another FTP, after all edits and deletions. */
function hasOtherIndoorFtp(before: any[], after: any[]) {
  const types = [...before, ...after].flatMap((profile) => profile.types ?? [])
  return ['VirtualRide', 'Indoor Cycling', ...types.filter(isIndoorRide)].some(
    (type) =>
      indoorFtpFor(type, findSportProfile<any>(before, type)) !==
      indoorFtpFor(type, findSportProfile<any>(after, type))
  )
}

export const athleteMetricsService = {
  /**
   * Update athlete metrics (FTP, Weight, heart rates) and automatically recalculate zones.
   * Updates both the global User record and the Default Sport Profile.
   */
  async updateMetrics(
    userId: string,
    metrics: {
      ftp?: number | null
      weight?: number | null
      maxHr?: number | null
      lthr?: number | null
      restingHr?: number | null
      date?: Date
    },
    options: { sportType?: string; weightUpdateSource?: 'manual' | 'sync' } = {}
  ) {
    const { sportType, weightUpdateSource = 'manual' } = options
    const user = await userRepository.getById(userId)
    if (!user) throw new Error('User not found')

    // A given date is already a calendar day; "now" means today where the athlete is.
    const measurementDay = () => {
      if (!metrics.date) return getUserLocalDate(user.timezone || 'UTC', new Date())
      const day = new Date(metrics.date)
      day.setUTCHours(0, 0, 0, 0)
      return day
    }

    // A sync must not replace a weight the athlete corrected for that day.
    let isWeightCorrected = false
    if (weightUpdateSource === 'sync' && metrics.weight != null) {
      const weight = await resolveSyncedWeight(userId, measurementDay(), metrics.weight)
      // The day keeps what the provider sent, so that the next sync finds nothing new.
      isWeightCorrected = weight !== metrics.weight
      metrics = { ...metrics, weight }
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
    if (metrics.restingHr !== undefined) userUpdateData.restingHr = metrics.restingHr

    if (shouldSkipProfileWeightUpdate) {
      effectiveMetrics.weight = undefined
    }

    // 2. Prepare Sport Profile Update (for Default profile)
    if (metrics.ftp !== undefined) sportUpdateData.ftp = metrics.ftp
    if (metrics.maxHr !== undefined) sportUpdateData.maxHr = metrics.maxHr
    if (metrics.lthr !== undefined) sportUpdateData.lthr = metrics.lthr
    if (metrics.restingHr !== undefined) sportUpdateData.restingHr = metrics.restingHr

    // 3. Recalculate Zones
    // Only a changed threshold rebuilds calculated zones; custom zones are kept.
    const withZones = (profile: any, values = sportUpdateData) => {
      const zones = resolveZonesForUpdate(profile, values)
      const zoneConfiguration = resolveZoneConfiguration(profile, {}, zones)
      return {
        ...values,
        ...(zoneConfiguration ? { zoneConfiguration } : {}),
        ...(zones.powerZones ? { powerZones: zones.powerZones } : {}),
        ...(zones.hrZones ? { hrZones: zones.hrZones } : {})
      }
    }
    const ftp = metrics.ftp === undefined ? user.ftp : metrics.ftp
    const maxHr = metrics.maxHr === undefined ? user.maxHr : metrics.maxHr
    const lthr = metrics.lthr === undefined ? user.lthr : metrics.lthr

    // 4. Persist Updates
    const oldMetrics = await prisma.user.findUnique({
      where: { id: userId },
      select: { ftp: true, lthr: true, maxHr: true }
    })

    const profilesBefore = metrics.ftp ? await sportSettingsRepository.getByUserId(userId) : null

    const updateUser = async (): Promise<User> => {
      if (Object.keys(userUpdateData).length === 0) return user
      const isSyncedWeight = weightUpdateSource === 'sync' && userUpdateData.weight !== undefined
      try {
        return await prisma.user.update({
          where: { id: userId, ...(isSyncedWeight ? NOT_LOCKED : {}) },
          data: userUpdateData
        })
      } catch (error) {
        if (!isSyncedWeight || !isMissingRow(error)) throw error
        // The athlete locked the profile weight since it was read above.
        delete userUpdateData.weight
        effectiveMetrics.weight = undefined
        return updateUser()
      }
    }
    const updatedUser = await updateUser()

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
    const specificProfile = sportType
      ? await sportSettingsRepository.getForActivityType(userId, sportType)
      : null
    const updates = new Map<any, Record<string, number | null>>()
    if (specificProfile) {
      for (const [field, value] of Object.entries(sportUpdateData)) {
        const owner = thresholdProfile(specificProfile, field)
        if (!updates.has(owner)) updates.set(owner, {})
        updates.get(owner)![field] = value as number | null
      }
      for (const [owner, values] of updates) {
        await prisma.sportSettings.update({
          where: { id: owner.id },
          data: withZones(owner, values)
        })
      }
    }

    // Update Default Sport Profile
    const defaultProfile = await sportSettingsRepository.getDefault(userId)
    if (defaultProfile) {
      const defaultUpdateData = withZones(defaultProfile)
      // Zones that were emptied stay so until their threshold changes
      const isEmptied = (zones: 'powerZones' | 'hrZones', ...thresholds: string[]) =>
        !!(defaultProfile.zoneConfiguration as any)?.clearedZones?.[zones] &&
        thresholds.every(
          (key) =>
            defaultUpdateData[key] === undefined ||
            defaultUpdateData[key] === (defaultProfile as any)[key]
        )
      // A new Default profile starts without zones
      if (
        !defaultProfile.powerZones?.length &&
        !defaultUpdateData.powerZones?.length &&
        !isEmptied('powerZones', 'ftp') &&
        ftp
      ) {
        defaultUpdateData.powerZones = calculatePowerZones(ftp)
      }
      if (
        !defaultProfile.hrZones?.length &&
        !defaultUpdateData.hrZones?.length &&
        !isEmptied('hrZones', 'lthr', 'maxHr') &&
        (maxHr || lthr)
      ) {
        defaultUpdateData.hrZones = calculateHrZones(lthr || Math.round(maxHr! * 0.9), maxHr)
      }
      await prisma.sportSettings.update({
        where: { id: defaultProfile.id },
        data: defaultUpdateData
      })
    }

    if (profilesBefore) {
      const profiles = await sportSettingsRepository.getByUserId(userId)
      await scheduleFirstPowerLoads(userId, profilesBefore, profiles)
    }

    // 5. Weight History
    if (metrics.weight !== undefined && metrics.weight !== null && !isWeightCorrected) {
      const day = measurementDay()
      const roundedWeight = roundToTwoDecimals(metrics.weight)

      try {
        if (weightUpdateSource === 'sync') {
          await wellnessRepository.saveSyncedWeight(userId, day, roundedWeight)
          // The athlete may have corrected the day since this sync read it.
          const current = await resolveSyncedWeight(userId, day, roundedWeight)
          if (current !== roundedWeight) {
            if (effectiveMetrics.weight !== undefined) effectiveMetrics.weight = current
            await this.releaseSyncedWeight(userId, roundedWeight)
          }
        } else {
          await wellnessRepository.saveEnteredWeight(userId, day, roundedWeight)
        }
      } catch (e) {
        console.error(`[MetricsService] Failed to log weight history:`, e)
      }
    }

    // 6. Sync Goal Progress
    await this.syncGoalProgress(userId, effectiveMetrics)

    // Only a changed threshold answers a recommendation; syncs repeat the same values.
    const changed = {
      ftp: metrics.ftp !== oldMetrics?.ftp ? metrics.ftp : undefined,
      lthr: metrics.lthr !== oldMetrics?.lthr ? metrics.lthr : undefined,
      maxHr: metrics.maxHr !== oldMetrics?.maxHr ? metrics.maxHr : undefined
    }
    await this.resolveThresholdRecommendations(userId, changed)
    for (const [owner, values] of updates) {
      if (owner.isDefault) continue
      const changes = Object.fromEntries(
        Object.entries(changed).filter(([field]) => field in values)
      )
      await this.resolveThresholdRecommendations(userId, changes, owner)
    }

    // 7. REACTIVE: Update metabolic plan synchronously
    // If weight or FTP changed, the whole fueling plan needs updating
    if (effectiveMetrics.weight !== undefined || effectiveMetrics.ftp !== undefined) {
      // A sync sends the same values again and again, so the days ahead only follow a change
      const hasChanged =
        updatedUser.weight !== user.weight ||
        (metrics.ftp !== undefined && metrics.ftp !== user.ftp)
      await this.updateFuelingPlans(userId, hasChanged)
    }

    return updatedUser
  },

  /**
   * A synced weight is copied into the profile. When the athlete takes that reading back, the copy
   * follows what is left in Measurements. A value they typed into the profile stays.
   */
  async releaseSyncedWeight(userId: string, removed: number) {
    // The athlete's change is saved by now, so a failure here must not fail it.
    try {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { weight: true, weightSourceMode: true }
      })
      if (!user?.weight || user.weightSourceMode === 'PROFILE_LOCK') return
      const weight = roundToTwoDecimals(user.weight)
      if (weight !== roundToTwoDecimals(removed)) return

      const typed = await prisma.bodyMeasurementEntry.findFirst({
        where: {
          userId,
          metricKey: 'weight',
          source: 'profile_manual',
          value: weight,
          isDeleted: false
        },
        select: { id: true }
      })
      if (typed) return

      const latest = await bodyMeasurementRepository.getLatestForMetric(userId, 'weight', {
        value: { gt: 0 }
      })
      await prisma.user.update({
        // The athlete may have entered or locked another weight since the read above.
        where: { id: userId, weight: user.weight, ...NOT_LOCKED },
        data: { weight: latest?.value ?? null }
      })
    } catch (error) {
      if (isMissingRow(error)) return
      console.error('[MetricsService] Failed to update the profile weight:', error)
    }
  },

  /**
   * Runs a write that may change the weight in use, and has the fueling plans follow. For writes
   * that leave the profile weight alone, such as a wellness entry or a body measurement.
   */
  async withFuelingFollowingWeight<T>(userId: string, write: () => Promise<T>): Promise<T> {
    const weight = async () =>
      (await bodyMetricResolver.resolveEffectiveWeight(userId).catch(() => null))?.value
    const before = await weight()
    const result = await write()
    if ((await weight()) !== before) await this.updateFuelingPlans(userId, true)
    return result
  },

  /**
   * The same for writes of sport settings that can change the FTP of indoor rides. They save one
   * profile after the other, and what one that fails has saved is no change for the next import.
   */
  async withFuelingFollowingIndoorFtp<T>(userId: string, write: () => Promise<T>): Promise<T> {
    const before = await sportSettingsRepository.getByUserId(userId)
    try {
      return await write()
    } finally {
      const after = await sportSettingsRepository.getByUserId(userId).catch((error) => {
        console.error('[MetricsService] Failed to read the saved sport settings:', error)
        return before
      })
      await scheduleFirstPowerLoads(userId, before, after)
      if (hasOtherIndoorFtp(before, after)) await this.updateFuelingPlans(userId, true)
    }
  },

  async updateFuelingPlans(userId: string, includeDaysAhead: boolean) {
    try {
      if (!(await isNutritionTrackingEnabled(userId))) return
      const timezone = await getUserTimezone(userId)
      const today = getUserLocalDate(timezone)
      await metabolicService.calculateFuelingPlanForDate(userId, today, { persist: true })
      if (includeDaysAhead) {
        await refreshStoredFuelingPlans(userId, upcomingFuelingDays(today, 1), 'MetricsService', {
          alreadyCalculated: today
        })
      }
    } catch (err) {
      console.error('[MetricsService] Failed to update metabolic plan:', err)
    }
  },

  /**
   * Follow up on sport settings the athlete saved. Forms send every profile with every
   * threshold, so only values that differ from the stored ones count.
   */
  async applySportThresholdChanges(userId: string, stored: any[], submitted: any[]) {
    let defaultFtp: number | null | undefined

    for (const setting of submitted) {
      const previous = stored.find((profile) =>
        setting.id
          ? profile.id === setting.id
          : setting.externalId &&
            profile.externalId === setting.externalId &&
            profile.source === setting.source
      )
      const changed: Record<string, number | null> = {}
      for (const key of ['ftp', 'lthr', 'maxHr', 'thresholdPace']) {
        const value = setting[key]
        const before = previous?.[key] ?? null
        if (value === undefined || value === before) continue
        if (value !== null && before !== null && Math.abs(value - before) < 0.001) continue
        changed[key] = value
      }
      if (Object.keys(changed).length === 0) continue

      await this.resolveThresholdRecommendations(
        userId,
        changed,
        previous ?? { name: setting.name }
      )
      if (previous?.isDefault && changed.ftp !== undefined) defaultFtp = changed.ftp
      if (previous?.isDefault) {
        // The general values follow this profile, so the change is logged as in updateMetrics.
        const logs = (['FTP', 'LTHR', 'MAX_HR'] as const).flatMap((type) => {
          const key = THRESHOLD_FIELDS[type]!
          if (changed[key] === undefined) return []
          return [
            {
              userId,
              type,
              value: changed[key] || 0,
              oldValue: previous[key],
              source: 'MANUAL',
              date: new Date()
            }
          ]
        })
        if (logs.length > 0) await prisma.metricHistory.createMany({ data: logs })
      }
    }

    if (defaultFtp) await this.syncGoalProgress(userId, { ftp: defaultFtp })
    // Indoor rides are fueled with the indoor FTP
    const current = await sportSettingsRepository.getByUserId(userId)
    await scheduleFirstPowerLoads(userId, stored, current)
    if (defaultFtp !== undefined || hasOtherIndoorFtp(stored, current)) {
      await this.updateFuelingPlans(userId, true)
    }
  },

  /**
   * Mark active threshold recommendations as completed if the user has updated their metrics.
   * With a sport profile, only its own ones; without or with the default one, those that set the
   * general values.
   */
  async resolveThresholdRecommendations(
    userId: string,
    metrics: {
      ftp?: number | null
      lthr?: number | null
      maxHr?: number | null
      thresholdPace?: number | null
    },
    profile?: { id?: string; name?: string | null; isDefault?: boolean }
  ) {
    const metricsToResolve = []
    if (metrics.ftp !== undefined) metricsToResolve.push('FTP')
    if (metrics.lthr !== undefined) metricsToResolve.push('LTHR')
    if (metrics.maxHr !== undefined) metricsToResolve.push('MAX_HR')
    if (metrics.thresholdPace !== undefined) metricsToResolve.push('THRESHOLD_PACE')

    if (metricsToResolve.length === 0) return

    const where: Prisma.RecommendationWhereInput = {
      userId,
      metric: { in: metricsToResolve },
      status: 'ACTIVE',
      sourceType: 'workout'
    }
    const active = await prisma.recommendation.findMany({
      where,
      select: { id: true, metric: true, history: true }
    })
    const ids: string[] = []
    for (const { id, metric, history } of active) {
      const target = history as {
        workoutId?: unknown
        sportName?: string | null
        sportProfileId?: string | null
        newValue?: unknown
      } | null
      const sportName = target?.sportName?.trim()
      // The heart rate went higher than what was entered, so the advice still holds.
      if (metric === 'MAX_HR' && metrics.maxHr && Number(target?.newValue) > metrics.maxHr) continue
      // There is no general pace, so a pace always belongs to one profile.
      const isGeneral = !profile || (profile.isDefault && metric !== 'THRESHOLD_PACE')
      // Only FTP and LTHR recommendations can leave the general values alone.
      const isAlwaysGeneral = !profile && metric !== 'FTP' && metric !== 'LTHR'
      const matches = isAlwaysGeneral
        ? true
        : isGeneral
          ? await findThresholdTarget(userId, metric, target).then(
              (found) => !found.isOwnThreshold && !found.isMissing
            )
          : target?.sportProfileId && profile.id
            ? target.sportProfileId === profile.id
            : sportName
              ? sportName === profile.name?.trim()
              : profile.isDefault === true
      if (matches) ids.push(id)
    }
    if (ids.length === 0) return
    where.id = { in: ids }

    await prisma.recommendation.updateMany({
      where,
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
   * Throws a ThresholdConflictError when the value changed since the detection.
   */
  async applyThresholdRecommendation(
    recommendation: {
      userId: string
      sourceType: string
      metric: string
      status?: string
      history?: unknown
    },
    client: Prisma.TransactionClient = prisma
  ) {
    if (recommendation.sourceType !== 'workout') return false

    const metric = recommendation.metric
    if (!['FTP', 'LTHR', 'MAX_HR', 'THRESHOLD_PACE'].includes(metric)) return false

    const history = recommendation.history as
      | {
          oldValue?: unknown
          newValue?: unknown
          workoutId?: unknown
          workoutType?: unknown
          sportName?: unknown
          sportProfileId?: unknown
        }
      | null
      | undefined
    const newValue = Number(history?.newValue)
    if (!Number.isFinite(newValue) || newValue <= 0) return false

    const user = await client.user.findUnique({
      where: { id: recommendation.userId },
      select: { id: true, ftp: true, lthr: true, maxHr: true }
    })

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

    const profilesToUpdate = new Map<string, any>()
    const target = await findThresholdTarget(recommendation.userId, metric, history, client)
    const { defaultProfile, sportProfile, isOwnThreshold, isMissing } = target
    if (isMissing) {
      throw new ThresholdConflictError(
        'The sport profile of this recommendation no longer exists, so nothing was changed.'
      )
    }

    if (recommendation.status !== 'COMPLETED' && typeof history?.workoutId === 'string') {
      const workout = await client.workout.findUnique({
        where: { id: history.workoutId },
        select: { type: true, isDuplicate: true }
      })
      if (!workout) {
        throw new ThresholdConflictError(
          'The activity behind this recommendation was deleted, so nothing was changed. You can dismiss this recommendation.'
        )
      }
      if (workout.isDuplicate) {
        throw new ThresholdConflictError(
          'The activity behind this recommendation was merged into another one, so nothing was changed. You can dismiss this recommendation.'
        )
      }
      // Detections made such recommendations until CW-1406, and they can still be waiting.
      if (metric === 'FTP' && !canDetectFtp(workout.type, isOwnThreshold)) {
        throw new ThresholdConflictError(
          "This value comes from the power of another sport, which can't be compared with your cycling FTP, so nothing was changed. You can dismiss this recommendation."
        )
      }
      if (
        await isFromOtherSport(recommendation.userId, metric, history, workout.type, target, client)
      ) {
        throw new ThresholdConflictError(
          'The activity behind this recommendation belongs to another sport now, so nothing was changed. You can dismiss this recommendation.'
        )
      }
    }

    // The value the detection compared with, in the unit of the recommendation.
    const field = THRESHOLD_FIELDS[metric]!
    const isPace = field === 'thresholdPace'
    const general = field === 'thresholdPace' ? null : user[field]
    const current = readStoredThreshold(metric, target, user)

    const isSame = (a: number, b: number) => Math.abs(a - b) < 0.5

    // The general values also hold for other sports, so one sport can only raise them.
    const raises = (value: number | null | undefined) => !value || Math.round(newValue) > value
    const updatesGeneral = !isOwnThreshold && !isPace
    const updatesUser = updatesGeneral && raises(general)
    const updatesDefault =
      updatesGeneral &&
      !!sportProfile &&
      !!defaultProfile &&
      defaultProfile.id !== sportProfile.id &&
      raises(defaultProfile[field] || general)

    const isApplied = current !== null && isSame(current, newValue)
    if (isApplied && (recommendation.status === 'COMPLETED' || (!updatesUser && !updatesDefault))) {
      return true
    }

    // Without a recorded old value: a detection only ever improves on the value of its time.
    const isUnchanged =
      current === null ||
      isApplied ||
      // A sport without its own maximum follows the general one, which another sport may have raised.
      (metric === 'MAX_HR' && !sportProfile?.maxHr && current < newValue) ||
      (typeof history?.oldValue === 'number'
        ? isSame(current, history.oldValue)
        : isPace
          ? current > newValue
          : current < newValue)
    if (recommendation.status === 'COMPLETED' || !isUnchanged) {
      throw new ThresholdConflictError(
        'This threshold has changed since the recommendation was created, so your current value was kept.'
      )
    }

    if (updatesUser) {
      await client.user.update({
        where: { id: recommendation.userId },
        data: userUpdateData
      })
      // Logged like a value typed by hand, so that earlier activities keep the one from before.
      await client.metricHistory.create({
        data: {
          userId: recommendation.userId,
          type: metric,
          value: Math.round(newValue),
          // Rides went by the FTP of their profile, which can differ from the general one.
          oldValue: metric === 'FTP' && !isApplied ? current : general,
          source: 'MANUAL',
          date: new Date()
        }
      })
    }

    if (updatesDefault) profilesToUpdate.set(defaultProfile!.id, defaultProfile)
    const ownProfile = sportProfile ?? defaultProfile
    if (ownProfile && !isApplied) profilesToUpdate.set(ownProfile.id, ownProfile)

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
        ...(zones.hrZones ? { hrZones: zones.hrZones } : {}),
        ...(zones.paceZones ? { paceZones: zones.paceZones } : {})
      }

      await client.sportSettings.update({
        where: { id: profile.id },
        data
      })
    }

    if (metric === 'FTP' && updatesUser) {
      await this.syncGoalProgress(recommendation.userId, { ftp: Math.round(newValue) }, client)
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
    },
    client: Prisma.TransactionClient = prisma
  ) {
    const activeGoals = await client.goal.findMany({
      where: {
        userId,
        status: 'ACTIVE'
      }
    })

    for (const goal of activeGoals) {
      const updateData: any = {}

      const liveMetric = getGoalLiveMetric(goal)

      // Update Weight Goals
      if (liveMetric === 'weight' && metrics.weight !== undefined && metrics.weight !== null) {
        updateData.currentValue = roundToTwoDecimals(metrics.weight)
      }

      // Update FTP Goals
      if (liveMetric === 'ftp' && metrics.ftp !== undefined && metrics.ftp !== null) {
        updateData.currentValue = metrics.ftp
      }

      if (Object.keys(updateData).length > 0) {
        await client.goal.update({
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
