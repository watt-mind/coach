import {
  DEFAULT_TIMEZONE,
  formatDateUTC,
  getEndOfDayUTC,
  getStartOfDayUTC,
  getUserLocalDate
} from '../date'
import { prisma } from '../db'
import { lockUser, USER_LOCK_TRANSACTION } from '../user-lock'
import { athleteMetricsService } from '../athleteMetricsService'
import { roundToTwoDecimals } from '../number'
import { scoreTrendExplanationRepository } from '../repositories/scoreTrendExplanationRepository'
import { sportSettingsRepository } from '../repositories/sportSettingsRepository'
import { dispatchTask } from '../task-dispatcher'
import { scheduleStressRecalculation } from '../calculate-workout-stress'
import { workoutRepository } from '../repositories/workoutRepository'
import { userRepository } from '../repositories/userRepository'
import { bodyMeasurementService } from './bodyMeasurementService'
import { bodyMeasurementRepository } from '../repositories/bodyMeasurementRepository'
import { wellnessRepository } from '../repositories/wellnessRepository'
import { isLaterMeasurement } from '../recorded-measurements'
import { slugifyPublicName } from '../../../shared/public-plans'
import { isOutOfRange, isPossibleBirthDate } from '../../../shared/body-ranges'
import {
  areImpossibleZones,
  impossibleSportSettings,
  isLthrAboveMaxHr
} from '../../../shared/sport-setting-ranges'
import { isImpossibleThresholdPace } from '../../../shared/threshold-pace-plausibility'
import {
  BODY_RANGE_ERRORS,
  LTHR_ABOVE_MAX_HR_ERROR,
  SPORT_SETTING_ERRORS,
  THRESHOLD_PACE_ERROR,
  ZONE_BOUNDS_ERROR
} from '../body-range-errors'
import { sameZones } from '../sport-zone-update'

/** A value that must not be saved; the message is for the athlete. */
export class ProfileInputError extends Error {}

function assertInRange(entry: Record<string, any>, stored: any) {
  const [field] = impossibleSportSettings(entry, stored)
  if (field) throw new ProfileInputError(SPORT_SETTING_ERRORS[field])
}

/** Zones sent back with their stored limits are left alone, like the other old values. */
function assertPossibleZones(entry: Record<string, any>, stored: any) {
  for (const key of ['powerZones', 'hrZones', 'paceZones']) {
    const zones = entry[key]
    if (zones && !sameZones(zones, stored?.[key]) && areImpossibleZones(zones)) {
      throw new ProfileInputError(ZONE_BOUNDS_ERROR)
    }
  }
}

function assertLthrBelowMaxHr(entry: Record<string, any>, stored: any) {
  if (isLthrAboveMaxHr(entry, stored)) throw new ProfileInputError(LTHR_ABOVE_MAX_HR_ERROR)
}

/** Refuses thresholds that cannot be right; `stored` are the athlete's sport profiles. */
export function assertPossibleSportSettings(settings: any[], stored: any[]) {
  for (const setting of settings) {
    const before = stored.find((other) =>
      setting.id
        ? other.id === setting.id
        : setting.externalId &&
          other.externalId === setting.externalId &&
          other.source === setting.source
    )
    assertInRange(setting, before)
    assertLthrBelowMaxHr(setting, before)
    assertPossibleZones(setting, before)

    // Forms send the stored pace back, sometimes rounded
    const { thresholdPace } = setting
    const isSamePace = Math.abs(thresholdPace - (before?.thresholdPace ?? 0)) < 0.001
    const types = setting.types ?? before?.types
    const profile = { isDefault: before?.isDefault, types, thresholdPace }
    if (!isSamePace && isImpossibleThresholdPace(profile)) {
      throw new ProfileInputError(THRESHOLD_PACE_ERROR)
    }
  }
}

type ProfileUpdate = {
  /** Kilograms, whatever unit the athlete prefers. */
  weight?: number | null
  /** Centimetres. */
  height?: number | null
  ftp?: number | null
  maxHr?: number | null
  lthr?: number | null
  restingHr?: number | null
  /** The other columns of the user. */
  [field: string]: unknown
}

/** Weigh-ins with a time that the athlete entered, in the profile, the chat or Measurements. */
const OWN_WEIGH_IN_SOURCES = ['profile_manual', 'manual_measurement']

export const profileUpdateService = {
  /**
   * Saves profile values the athlete entered, in Settings or through a chat tool, with everything
   * that depends on them: history, the Default sport profile, zones, goals, fueling, measurements.
   */
  async updateProfile(
    userId: string,
    update: ProfileUpdate,
    {
      isWeighIn = false,
      weighedAt,
      isDayNamed = false
    }: {
      /** The athlete names the weight they had, so it counts also when it is the stored one. */
      isWeighIn?: boolean
      /** When a weigh-in was, if not now. A newer weight stays that of its day, and the current one. */
      weighedAt?: Date
      /** `weighedAt` only stands for a day that the athlete named, whose weight this now is. */
      isDayNamed?: boolean
    } = {}
  ) {
    const { weight, ftp, maxHr, lthr, restingHr, ...fields } = update
    // Stored as whole centimetres. The database would cut off the fraction of converted inches.
    if (fields.height != null) fields.height = Math.round(fields.height)
    const entered = { ftp, maxHr, lthr, restingHr }
    const hasThresholds = Object.values(entered).some((value) => value != null)
    const [currentUser, defaultProfile] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: {
          name: true,
          weight: true,
          height: true,
          dob: true,
          ftp: true,
          maxHr: true,
          lthr: true,
          restingHr: true,
          language: true,
          timezone: true,
          weightSourceMode: true
        }
      }),
      hasThresholds ? sportSettingsRepository.getDefault(userId) : null
    ])

    if (fields.name !== undefined && !fields.name) {
      if (currentUser?.name?.trim()) throw new ProfileInputError('Enter your name.')
      // An account that never had a name can save the rest
      delete fields.name
    }

    // A weight sent back unchanged by a form is no new measurement
    const weightChanged =
      weight !== undefined &&
      ((isWeighIn && weight !== null) ||
        (weight === null ? null : roundToTwoDecimals(weight)) !== currentUser?.weight)
    const heightChanged = fields.height !== undefined && fields.height !== currentUser?.height

    // Checked before anything is saved
    if (weightChanged && isOutOfRange('weight', weight)) {
      throw new ProfileInputError(BODY_RANGE_ERRORS.weight)
    }
    if (heightChanged && isOutOfRange('height', fields.height)) {
      throw new ProfileInputError(BODY_RANGE_ERRORS.height)
    }

    // Clients show the values of the Default sport profile where it has them, and send them back
    const shown: Record<string, any> = Object.fromEntries(
      (Object.keys(entered) as (keyof typeof entered)[]).map((field) => [
        field,
        defaultProfile?.[field] || currentUser?.[field]
      ])
    )
    const changed = Object.entries(entered).filter(([field, value]) => value !== shown[field])
    assertInRange(Object.fromEntries(changed), currentUser)
    assertLthrBelowMaxHr(entered, shown)

    if (typeof fields.dob === 'string' && fields.dob) {
      const birthDate = fields.dob.slice(0, 10)
      const isChanged = birthDate !== currentUser?.dob?.toISOString().slice(0, 10)
      if (isChanged && !isPossibleBirthDate(birthDate, new Date().toISOString().slice(0, 10))) {
        throw new ProfileInputError(BODY_RANGE_ERRORS.dob)
      }
    }

    const timezoneChanged =
      fields.timezone !== undefined &&
      (fields.timezone || DEFAULT_TIMEZONE) !== (currentUser?.timezone || DEFAULT_TIMEZONE)
    if (Object.keys(fields).length > 0) {
      const data: Record<string, any> = { ...fields }
      if (data.sex === 'M') data.sex = 'Male'
      if (data.sex === 'F') data.sex = 'Female'
      if (data.dob) data.dob = new Date(data.dob)
      if (data.publicAuthorSlug !== undefined) {
        data.publicAuthorSlug = data.publicAuthorSlug?.trim()
          ? slugifyPublicName(data.publicAuthorSlug)
          : null
      }

      const save = async () => {
        const saved = await userRepository.update(userId, data)
        // Stored fitness and fatigue build on the sum of each local day's workouts.
        if (timezoneChanged) {
          const [first] = await workoutRepository
            .getForUser(userId, {
              orderBy: { date: 'asc' },
              select: { date: true },
              limit: 1
            })
            .catch(() => [{ date: new Date(0) }])
          if (first) await scheduleStressRecalculation(userId, first.date)
        }
        return saved
      }
      // Locking or unlocking the profile weight can change the weight in use
      if (
        data.weightSourceMode !== undefined &&
        data.weightSourceMode !== currentUser?.weightSourceMode
      ) {
        await athleteMetricsService.withFuelingFollowingWeight(userId, save)
      } else {
        await save()
      }

      // Cached explanations are written in one language and are not stored by it
      if (data.language !== undefined && data.language !== currentUser?.language) {
        await scoreTrendExplanationRepository.expireAll(userId)
      }
    }

    const measurementWrites: Promise<unknown>[] = []
    const timezone = currentUser?.timezone || DEFAULT_TIMEZONE
    let weighInAt = weighedAt ?? new Date()
    const weighInDay = getUserLocalDate(timezone, weighInAt)
    const isPastWeighIn = isWeighIn && weight != null && weighedAt !== undefined
    const onDay = {
      gte: getStartOfDayUTC(timezone, weighInAt),
      ...(weighedAt ? { lte: getEndOfDayUTC(timezone, weighedAt) } : {})
    }
    // A device brings its later reading of the day without the athlete, whose own weight stands
    const ownOnDay = {
      userId,
      metricKey: 'weight',
      isDeleted: false,
      source: { in: OWN_WEIGH_IN_SOURCES }
    }
    if (isPastWeighIn && isDayNamed) {
      const corrected = await prisma.bodyMeasurementEntry.findFirst({
        where: { ...ownOnDay, recordedAt: { ...onDay, gte: weighInAt } },
        orderBy: { recordedAt: 'desc' },
        select: { recordedAt: true }
      })
      if (corrected) weighInAt = new Date(corrected.recordedAt.getTime() + 1)
    }
    const isEarlierDay = isPastWeighIn && weighInDay < getUserLocalDate(timezone, new Date())
    // Saying the same weight twice on one day is one weigh-in, unless another came in between
    const lastOnDay =
      isWeighIn &&
      weight != null &&
      (await prisma.bodyMeasurementEntry.findFirst({
        where: {
          userId,
          metricKey: 'weight',
          isDeleted: false,
          recordedAt: { ...onDay, ...(weighedAt ? { lte: weighInAt } : {}) }
        },
        orderBy: [{ recordedAt: 'desc' }, { createdAt: 'desc' }],
        select: { value: true }
      }))
    const isRecorded = lastOnDay && lastOnDay.value === roundToTwoDecimals(weight!)
    if (weightChanged && !isRecorded) {
      measurementWrites.push(
        isPastWeighIn
          ? bodyMeasurementService.recordProfileMetrics(userId, { weight }, weighInAt)
          : bodyMeasurementService.recordProfileMetrics(userId, { weight })
      )
    }
    if (heightChanged) {
      measurementWrites.push(
        bodyMeasurementService.recordProfileMetrics(userId, { height: fields.height })
      )
    }
    await Promise.all(measurementWrites)

    let isCurrentWeight = true
    let isDayWeight = true
    if (isPastWeighIn) {
      const latest = await bodyMeasurementRepository.getLatestForMetric(userId, 'weight')
      isCurrentWeight = !latest || !isLaterMeasurement(latest, { recordedAt: weighInAt }, timezone)
    }
    if (!isCurrentWeight) {
      const laterOnDay = await prisma.bodyMeasurementEntry.findFirst({
        where: { ...ownOnDay, recordedAt: { ...onDay, gt: weighInAt } },
        select: { id: true }
      })
      isDayWeight = !laterOnDay
      if (isDayWeight) {
        await wellnessRepository.saveEnteredWeight(userId, weighInDay, roundToTwoDecimals(weight!))
      }
    }

    // Last, because the fueling plans it recalculates read the measurements and fields above.
    // This also handles goal syncing and zone recalculation.
    await athleteMetricsService.updateMetrics(
      userId,
      {
        ftp,
        ...(isEarlierDay
          ? { date: weighInDay }
          : weightChanged && typeof fields.timezone === 'string'
            ? { date: getUserLocalDate(fields.timezone) }
            : {}),
        weight: weightChanged && isCurrentWeight ? weight : undefined,
        maxHr,
        lthr,
        restingHr
      },
      { weightUpdateSource: 'manual' }
    )

    // Stored meal windows are instants, placed in the zone the athlete had then
    // A changed weight or FTP had updateMetrics recalculate the same days, in the new zone
    const isRecalculated = weightChanged || (ftp !== undefined && ftp !== currentUser?.ftp)
    if (timezoneChanged && !isRecalculated) {
      await athleteMetricsService.updateFuelingPlans(userId, true)
    }
    // Past days are not part of that
    if (timezoneChanged) {
      await dispatchTask(
        'refresh-timezone-days',
        {
          userId,
          oldTimezone: currentUser?.timezone || DEFAULT_TIMEZONE,
          newTimezone: fields.timezone || DEFAULT_TIMEZONE
        },
        { concurrencyKey: userId, tags: [`user:${userId}`] }
      ).catch((err) => {
        console.error('[ProfileUpdate] Failed to queue the days moved by the time zone:', err)
      })
    }

    if (isEarlierDay || !isCurrentWeight) {
      return { day: formatDateUTC(weighInDay), isCurrentWeight, isDayWeight }
    }
  },

  /** Saves sport profiles the athlete edited or deleted, and follows up on changed thresholds. */
  async updateSportSettings(userId: string, settings: any[], deletedIds: string[] = []) {
    const { stored, updated } = await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      const stored = await sportSettingsRepository.getByUserId(userId, tx)
      assertPossibleSportSettings(settings, stored)
      const updated = await sportSettingsRepository.upsertSettings(userId, settings, tx)
      return { stored, updated }
    }, USER_LOCK_TRANSACTION)
    // After the upsert, so that a deletion wins over a stale entry in the list
    if (deletedIds.length > 0) await sportSettingsRepository.deleteSettings(userId, deletedIds)
    await athleteMetricsService.applySportThresholdChanges(userId, stored, settings)
    return updated
  }
}
