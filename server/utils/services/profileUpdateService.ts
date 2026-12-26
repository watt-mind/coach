import { getUserLocalDate } from '../date'
import { prisma } from '../db'
import { athleteMetricsService } from '../athleteMetricsService'
import { roundToTwoDecimals } from '../number'
import { sportSettingsRepository } from '../repositories/sportSettingsRepository'
import { userRepository } from '../repositories/userRepository'
import { bodyMeasurementService } from './bodyMeasurementService'
import { slugifyPublicName } from '../../../shared/public-plans'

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
        weight: true,
        height: true
      }
    })

    // A weight sent back unchanged is no new measurement
    const weightChanged =
      weight !== undefined &&
      (weight === null ? null : roundToTwoDecimals(weight)) !== currentUser?.weight

    // This also handles goal syncing and zone recalculation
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

      await userRepository.update(userId, data)
    }

    const measurementWrites: Promise<unknown>[] = []
    if (weightChanged) {
      measurementWrites.push(bodyMeasurementService.recordProfileMetrics(userId, { weight }))
    }
    if (fields.height !== undefined && fields.height !== currentUser?.height) {
      measurementWrites.push(
        bodyMeasurementService.recordProfileMetrics(userId, { height: fields.height })
      )
    }
    await Promise.all(measurementWrites)
  },

  /** Saves sport profiles the athlete edited, and follows up on changed thresholds. */
  async updateSportSettings(userId: string, settings: any[]) {
    const stored = await sportSettingsRepository.getByUserId(userId)
    const updated = await sportSettingsRepository.upsertSettings(userId, settings)
    await athleteMetricsService.applySportThresholdChanges(userId, stored, settings)
    return updated
  }
}
