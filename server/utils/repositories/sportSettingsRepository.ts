import type { Prisma } from '@prisma/client'
import { createError } from 'h3'
import { prisma as globalPrisma } from '../db'
import { toPrismaInputJsonValue } from '../prisma-json'
import {
  normalizeTargetPolicy,
  parseLegacyLoadPreference,
  toLegacyLoadPreference
} from '../workout-target-policy'
import { normalizeTargetFormatPolicy } from '../workout-target-format-policy'
import { resolveZoneConfiguration, resolveZonesForUpdate } from '../sport-zone-update'
import { rememberDeletedSportProfiles } from '../deleted-sport-profiles'
import { findSportProfile } from '../../../shared/sport-family'

function resolveTargetPolicyAndLoadPreference(setting: any) {
  const targetPolicy = normalizeTargetPolicy(setting?.targetPolicy, setting?.loadPreference)
  const loadPreference = toLegacyLoadPreference(targetPolicy.fallbackOrder)
  const targetFormatPolicy = normalizeTargetFormatPolicy(setting?.targetFormatPolicy)
  return { targetPolicy, loadPreference, targetFormatPolicy }
}

/** The target settings to write to a stored profile: only those that the payload has. */
function resolveTargetUpdate(existing: any, setting: any) {
  const update: Record<string, any> = {}
  if (setting.targetFormatPolicy) {
    update.targetFormatPolicy = toPrismaInputJsonValue(
      normalizeTargetFormatPolicy(setting.targetFormatPolicy)
    )
  }

  let targetPolicy
  if (setting.targetPolicy) {
    targetPolicy = normalizeTargetPolicy(setting.targetPolicy, setting.loadPreference)
  } else if (setting.loadPreference) {
    const stored = resolveTargetPolicyAndLoadPreference(existing)
    const fallbackOrder = parseLegacyLoadPreference(setting.loadPreference)
    // The preference cannot express RPE, so the same one again must not replace the stored order
    if (toLegacyLoadPreference(fallbackOrder) !== stored.loadPreference) {
      targetPolicy = normalizeTargetPolicy({
        ...stored.targetPolicy,
        primaryMetric: fallbackOrder[0],
        fallbackOrder
      })
    }
  }
  if (targetPolicy) {
    update.targetPolicy = toPrismaInputJsonValue(targetPolicy)
    update.loadPreference = toLegacyLoadPreference(targetPolicy.fallbackOrder)
  }
  return update
}

/**
 * The values of the Default profile to copy to the user: only those this update changed, so that
 * renaming the profile cannot bring an older value back.
 */
function changedUserMetrics(existing: any, setting: any, saved: any) {
  const metrics = ['ftp', 'lthr', 'maxHr', 'restingHr'] as const
  return Object.fromEntries(
    metrics
      .filter((key) => setting[key] !== undefined && saved[key] !== (existing?.[key] ?? null))
      .map((key) => [key, saved[key]])
  )
}

/** In m/s. Calculated pace zones end here, and no athlete is faster. */
const MAX_PACE_ZONE_MPS = 20

/**
 * Intervals.icu has historically returned pace zones in metres/minute, while Coach Watts stores and
 * consumes pace as m/s. The stored row stays as it is, but every caller gets m/s.
 */
function normalizePace(setting: any) {
  const pace = Number(setting.thresholdPace || 0)
  const zones: any[] = Array.isArray(setting.paceZones) ? setting.paceZones : []
  const fastest = Math.max(
    ...zones.flatMap((zone) => [Number(zone?.min), Number(zone?.max)]).filter(Number.isFinite),
    0
  )
  const isPerMinute = pace > 0 && fastest > MAX_PACE_ZONE_MPS && fastest > pace * 20
  if (!isPerMinute) return setting

  const toMps = (value: any) => (Number.isFinite(Number(value)) ? Number(value) / 60 : value)
  return {
    ...setting,
    // The threshold itself mostly came in m/s.
    thresholdPace: pace > MAX_PACE_ZONE_MPS ? pace / 60 : setting.thresholdPace,
    paceZones: zones.map((zone) => ({ ...zone, min: toMps(zone?.min), max: toMps(zone?.max) }))
  }
}

/**
 * A row in metres/minute is recognised by its pace and zones together. When one of them is written in
 * m/s, the other has to be too.
 */
function convertedPace(stored: any, setting: any, zones: any) {
  const inMps = normalizePace(stored)
  if (inMps === stored || (setting.thresholdPace === undefined && !zones.paceZones)) return {}
  return {
    thresholdPace:
      setting.thresholdPace === undefined ? inMps.thresholdPace : setting.thresholdPace,
    paceZones: zones.paceZones || inMps.paceZones
  }
}

const METRICS = ['ftp', 'lthr', 'maxHr', 'thresholdPace'] as const
const ZONES = ['powerZones', 'hrZones', 'paceZones'] as const
const filledFields = (setting: any) =>
  METRICS.filter((key) => setting[key]).length + ZONES.filter((key) => setting[key]?.length).length

/**
 * Copied accounts can hold a second Default profile. Only the fuller one is used, then the older one;
 * the rows stay as they are.
 */
function withoutExtraDefaults(settings: any[]) {
  const [main] = settings
    .filter((setting) => setting.isDefault)
    .sort(
      (a, b) =>
        filledFields(b) - filledFields(a) ||
        Number(a.createdAt) - Number(b.createdAt) ||
        String(a.id).localeCompare(String(b.id))
    )
  return settings.filter((setting) => !setting.isDefault || setting === main)
}

function normalizePersistedSetting(setting: any) {
  if (!setting) return setting
  const { targetPolicy, loadPreference, targetFormatPolicy } =
    resolveTargetPolicyAndLoadPreference(setting)

  return {
    ...normalizePace(setting),
    targetPolicy,
    loadPreference,
    targetFormatPolicy
  }
}

/**
 * A new profile of the athlete's own may come without zones; they then follow its thresholds. Zones
 * that were sent stay as they are, also empty ones.
 */
function withMissingZones(setting: any) {
  if (setting.source && setting.source !== 'manual') return setting
  const missing = Object.entries(resolveZonesForUpdate({}, setting)).filter(
    ([key, zones]) => setting[key] === undefined && zones?.length
  )
  return { ...setting, ...Object.fromEntries(missing) }
}

export const sportSettingsRepository = {
  /**
   * Get all sport settings for a user, ensuring a Default profile exists.
   */
  async getByUserId(userId: string, prismaOverride?: any, { createDefault = true } = {}) {
    const prisma = prismaOverride || globalPrisma
    const settings = await prisma.sportSettings.findMany({
      where: { userId },
      orderBy: { isDefault: 'desc' } // Default first
    })
    const normalizedSettings = withoutExtraDefaults(settings).map(normalizePersistedSetting)

    // Lazy create Default if missing
    if (createDefault && !normalizedSettings.some((s: any) => s.isDefault)) {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
          ftp: true,
          lthr: true,
          maxHr: true,
          restingHr: true
        }
      })

      if (user) {
        const defaultProfile = await this.createDefault(userId, user, prisma)
        normalizedSettings.unshift(defaultProfile)
      }
    }

    return normalizedSettings
  },

  /**
   * Get the default sport settings for a user.
   */
  async getDefault(userId: string, prismaOverride?: any) {
    const settings = await this.getByUserId(userId, prismaOverride)
    return settings.find((s: any) => s.isDefault) || null
  },

  /**
   * Create the default profile using user's basic settings.
   */
  async createDefault(userId: string, legacyProfile: any, prismaOverride?: any) {
    const prisma = prismaOverride || globalPrisma
    const { targetPolicy, loadPreference, targetFormatPolicy } =
      resolveTargetPolicyAndLoadPreference({
        // HR-first: works across sports and for athletes without a power meter.
        loadPreference: 'HR_PACE_POWER'
      })
    return await prisma.sportSettings
      .upsert({
        where: {
          userId_source_externalId: {
            userId,
            source: 'system',
            externalId: `default_${userId}`
          }
        },
        update: {
          isDefault: true,
          ftp: legacyProfile.ftp,
          lthr: legacyProfile.lthr,
          maxHr: legacyProfile.maxHr,
          restingHr: legacyProfile.restingHr
        },
        create: {
          userId,
          name: 'Default',
          isDefault: true,
          types: [],
          source: 'system',
          externalId: `default_${userId}`,
          ftp: legacyProfile.ftp,
          lthr: legacyProfile.lthr,
          maxHr: legacyProfile.maxHr,
          restingHr: legacyProfile.restingHr,
          hrZones: [], // Clean slate
          powerZones: [], // Clean slate
          paceZones: [],
          warmupTime: 10,
          cooldownTime: 10,
          loadPreference,
          targetPolicy: toPrismaInputJsonValue(targetPolicy),
          targetFormatPolicy: toPrismaInputJsonValue(targetFormatPolicy)
        }
      })
      .then(normalizePersistedSetting)
  },

  /**
   * Get the applicable sport settings for a specific activity type.
   * Falls back to Default if no specific match found.
   */
  async getForActivityType(
    userId: string,
    activityType: string,
    prismaOverride?: any,
    options?: { createDefault?: boolean }
  ) {
    return this.forActivityType(
      await this.getByUserId(userId, prismaOverride, options),
      activityType
    )
  },

  /** The profile for a sport out of settings that are already loaded. */
  forActivityType(allSettings: any[], activityType: string) {
    return findSportProfile<any>(allSettings, activityType)
  },

  /**
   * Delete the athlete's own sport profiles by ID. The Default profile is kept.
   */
  async deleteSettings(userId: string, ids: string[]) {
    const where = { id: { in: ids }, userId, isDefault: false }
    const synced = await globalPrisma.sportSettings.findMany({
      where: { ...where, source: 'intervals' },
      select: { externalId: true }
    })
    // Recorded first, so that a sync running now cannot bring a profile back.
    await rememberDeletedSportProfiles(
      userId,
      (synced || []).map((profile) => profile.externalId)
    )

    // The workouts at Garmin follow the dates of the profiles and the user, and a deleted profile
    // leaves none behind.
    const [, deleted] = await globalPrisma.$transaction([
      globalPrisma.user.update({ where: { id: userId }, data: { updatedAt: new Date() } }),
      globalPrisma.sportSettings.deleteMany({ where })
    ])
    return deleted
  },

  /**
   * Upsert a list of settings (used by sync or manual update).
   * Ensures Default profile is preserved/updated correctly.
   */
  async upsertSettings(
    userId: string,
    settingsPayload: any[],
    prisma: Prisma.TransactionClient = globalPrisma
  ) {
    // We handle updates by iterating.
    // Identify by ID if present, or externalId+source.

    const results = []

    for (const setting of settingsPayload) {
      // Logic to find existing record
      if (setting.id) {
        const existing = await prisma.sportSettings.findUnique({ where: { id: setting.id } })
        // Also when it was deleted: created again from a stale edit, it would miss its other values.
        if (!existing || existing.userId !== userId) {
          throw createError({ statusCode: 404, message: 'Sport settings not found' })
        }
        const zones = resolveZonesForUpdate(normalizePace(existing), setting)
        const updated = await prisma.sportSettings.update({
          where: { id: existing.id, userId },
          data: {
            name: setting.name,
            types: setting.types,
            ftp: setting.ftp,
            indoorFtp: setting.indoorFtp,
            wPrime: setting.wPrime,
            powerZones: zones.powerZones,
            eFtp: setting.eFtp,
            eWPrime: setting.eWPrime,
            pMax: setting.pMax,
            ePMax: setting.ePMax,
            powerSpikeThreshold: setting.powerSpikeThreshold,
            eftpMinDuration: setting.eftpMinDuration,
            lthr: setting.lthr,
            maxHr: setting.maxHr,
            hrZones: zones.hrZones,
            restingHr: setting.restingHr,
            hrLoadType: setting.hrLoadType,
            thresholdPace: setting.thresholdPace,
            paceZones: zones.paceZones,
            warmupTime: setting.warmupTime,
            cooldownTime: setting.cooldownTime,
            zoneConfiguration: resolveZoneConfiguration(normalizePace(existing), setting, zones),
            ...convertedPace(existing, setting, zones),
            ...resolveTargetUpdate(existing, setting)
          }
        })

        // Sync back to User model if this is the Default profile
        const userMetrics = changedUserMetrics(existing, setting, updated)
        if (updated.isDefault && Object.keys(userMetrics).length > 0) {
          await prisma.user.update({ where: { id: userId }, data: userMetrics })
        }

        results.push(normalizePersistedSetting(updated))
        continue
      }

      if (setting.externalId && setting.source) {
        const { targetPolicy, loadPreference, targetFormatPolicy } =
          resolveTargetPolicyAndLoadPreference(setting)
        const current = await prisma.sportSettings.findUnique({
          where: {
            userId_source_externalId: {
              userId,
              source: setting.source,
              externalId: setting.externalId
            }
          }
        })
        // A threshold may arrive without zones; an empty result leaves the stored ones.
        const zones = current ? resolveZonesForUpdate(normalizePace(current), setting) : setting
        // Use upsert to handle race conditions
        const upserted = await prisma.sportSettings.upsert({
          where: {
            userId_source_externalId: {
              userId,
              source: setting.source,
              externalId: setting.externalId
            }
          },
          update: {
            name: setting.name,
            types: setting.types,
            ftp: setting.ftp,
            indoorFtp: setting.indoorFtp,
            wPrime: setting.wPrime,
            powerZones: zones.powerZones?.length ? zones.powerZones : undefined,
            eFtp: setting.eFtp,
            eWPrime: setting.eWPrime,
            pMax: setting.pMax,
            ePMax: setting.ePMax,
            powerSpikeThreshold: setting.powerSpikeThreshold,
            eftpMinDuration: setting.eftpMinDuration,
            lthr: setting.lthr,
            maxHr: setting.maxHr,
            hrZones: zones.hrZones?.length ? zones.hrZones : undefined,
            restingHr: setting.restingHr,
            hrLoadType: setting.hrLoadType,
            thresholdPace: setting.thresholdPace,
            paceZones: zones.paceZones || undefined,
            warmupTime: setting.warmupTime,
            cooldownTime: setting.cooldownTime,
            // Emptied power and heart rate zones stay stored here, so only the pace zones go
            zoneConfiguration: resolveZoneConfiguration(
              current && normalizePace(current),
              setting,
              {
                paceZones: zones.paceZones
              }
            ),
            ...(current ? convertedPace(current, setting, zones) : {}),
            ...resolveTargetUpdate(current, setting)
          },
          create: {
            userId,
            ...withMissingZones(setting),
            // Only createDefault makes the Default profile, so that there is one.
            isDefault: false,
            loadPreference,
            source: setting.source,
            externalId: setting.externalId,
            targetPolicy: toPrismaInputJsonValue(targetPolicy),
            targetFormatPolicy: toPrismaInputJsonValue(targetFormatPolicy)
          }
        })

        // Sync back to User model if this is the Default profile
        const userMetrics = changedUserMetrics(current, setting, upserted)
        if (upserted.isDefault && Object.keys(userMetrics).length > 0) {
          await prisma.user.update({ where: { id: userId }, data: userMetrics })
        }

        results.push(normalizePersistedSetting(upserted))
        continue
      }

      // Create new (Fallback)
      const { targetPolicy, loadPreference, targetFormatPolicy } =
        resolveTargetPolicyAndLoadPreference(setting)
      const created = await prisma.sportSettings.create({
        data: {
          userId,
          ...withMissingZones(setting),
          isDefault: false,
          loadPreference,
          targetPolicy: toPrismaInputJsonValue(targetPolicy),
          targetFormatPolicy: toPrismaInputJsonValue(targetFormatPolicy),
          source: setting.source || 'manual',
          externalId: setting.externalId || `manual_${Date.now()}`
        }
      })
      results.push(normalizePersistedSetting(created))
    }

    // Profiles omitted from the payload are kept: callers may send partial lists.
    // Removal is explicit, via deleteSettings.

    return results
  }
}
