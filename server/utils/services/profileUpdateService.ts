import { getUserLocalDate } from '../date'
import { prisma } from '../db'
import { athleteMetricsService } from '../athleteMetricsService'
import { roundToTwoDecimals } from '../number'
import { scoreTrendExplanationRepository } from '../repositories/scoreTrendExplanationRepository'
import { sportSettingsRepository } from '../repositories/sportSettingsRepository'
import { userRepository } from '../repositories/userRepository'
import { bodyMeasurementService } from './bodyMeasurementService'
import { slugifyPublicName } from '../../../shared/public-plans'
import { isOutOfRange } from '../../../shared/body-ranges'
import { BODY_RANGE_ERRORS } from '../body-range-errors'

/** A value that must not be saved; the message is for the athlete. */
export class ProfileInputError extends Error {}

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

export const profileUpdateService = {
  /**
   * Saves profile values the athlete entered, in Settings or through a chat tool, with everything
   * that depends on them: history, the Default sport profile, zones, goals, fueling, measurements.
   */
  async updateProfile(userId: string, update: ProfileUpdate) {
    const { weight, ftp, maxHr, lthr, restingHr, ...fields } = update
    // Stored as whole centimetres. The database would cut off the fraction of converted inches.
    if (fields.height != null) fields.height = Math.round(fields.height)
    const currentUser = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        name: true,
        weight: true,
        height: true,
        language: true,
        timezone: true,
        weightSourceMode: true
      }
    })

    if (fields.name !== undefined && !fields.name) {
      if (currentUser?.name?.trim()) throw new ProfileInputError('Enter your name.')
      // An account that never had a name can save the rest
      delete fields.name
    }

    // A weight sent back unchanged is no new measurement
    const weightChanged =
      weight !== undefined &&
      (weight === null ? null : roundToTwoDecimals(weight)) !== currentUser?.weight
    const heightChanged = fields.height !== undefined && fields.height !== currentUser?.height

    // Checked before anything is saved
    if (weightChanged && isOutOfRange('weight', weight)) {
      throw new ProfileInputError(BODY_RANGE_ERRORS.weight)
    }
    if (heightChanged && isOutOfRange('height', fields.height)) {
      throw new ProfileInputError(BODY_RANGE_ERRORS.height)
    }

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

      const save = () => userRepository.update(userId, data)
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
    if (weightChanged) {
      measurementWrites.push(bodyMeasurementService.recordProfileMetrics(userId, { weight }))
    }
    if (heightChanged) {
      measurementWrites.push(
        bodyMeasurementService.recordProfileMetrics(userId, { height: fields.height })
      )
    }
    await Promise.all(measurementWrites)

    // Last, because the fueling plans it recalculates read the measurements and fields above.
    // This also handles goal syncing and zone recalculation.
    await athleteMetricsService.updateMetrics(
      userId,
      {
        ftp,
        ...(weightChanged && typeof fields.timezone === 'string'
          ? { date: getUserLocalDate(fields.timezone) }
          : {}),
        weight: weightChanged ? weight : undefined,
        maxHr,
        lthr,
        restingHr
      },
      { weightUpdateSource: 'manual' }
    )

    // Stored meal windows are instants, placed in the zone the athlete had then
    if (fields.timezone !== undefined && fields.timezone !== currentUser?.timezone) {
      await athleteMetricsService.updateFuelingPlans(userId, true)
    }
  },

  /** Saves sport profiles the athlete edited, and follows up on changed thresholds. */
  async updateSportSettings(userId: string, settings: any[]) {
    const stored = await sportSettingsRepository.getByUserId(userId)
    const updated = await sportSettingsRepository.upsertSettings(userId, settings)
    await athleteMetricsService.applySportThresholdChanges(userId, stored, settings)
    return updated
  }
}
