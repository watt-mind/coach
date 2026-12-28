import type { BodyMeasurementEntry, Prisma } from '@prisma/client'
import { prisma } from '../db'
import {
  isImpossibleMeasurement,
  isOutOfRange,
  MEASUREMENT_RANGE_FIELDS
} from '../../../shared/body-ranges'
import { BODY_RANGE_ERRORS } from '../body-range-errors'
import { LBS_TO_KG, roundToTwoDecimals } from '../number'
import { clearedBodyMetrics, isAthleteWrite } from '../wellness-edits'

type BodyMeasurementInput = {
  userId: string
  recordedAt: Date
  metricKey: string
  value: number
  unit: string
  displayName?: string | null
  source: string
  sourceRefType?: string | null
  sourceRefId?: string | null
  notes?: string | null
  // Set by replays of stored data, which must not override the user even as `manual_edit`.
  keepUserEdits?: boolean
  // The athlete entered this value, also when the client writes under another source.
  athleteEntry?: boolean
}

type WellnessMeasurementInput = {
  id: string
  date: Date
  weight?: number | null
  bodyFat?: number | null
  rawJson?: unknown
  athleteEntry?: boolean
  /** The merged wellness record: a value the athlete cleared there gets no measurement. */
  stored?: Parameters<typeof clearedBodyMetrics>[0]
}

const CM_PER_INCH = 2.54

// Set in `customMetrics` once the user corrects or deletes an entry.
export const USER_EDITED_KEY = 'userEdited'
// Values an entry held before, so that a sync repeating one of them is not mistaken for news.
const PREVIOUS_VALUES_KEY = 'previousValues'
const MAX_PREVIOUS_VALUES = 20

export function withPreviousValue(customMetrics: unknown, value: number) {
  const metrics = (customMetrics as Record<string, unknown> | null) || {}
  const previous = Array.isArray(metrics[PREVIOUS_VALUES_KEY])
    ? (metrics[PREVIOUS_VALUES_KEY] as number[])
    : []

  return {
    ...metrics,
    [PREVIOUS_VALUES_KEY]: [...previous.filter((item) => item !== value), value].slice(
      -MAX_PREVIOUS_VALUES
    )
  }
}

function isLockedByUserEdit(
  entry: { customMetrics?: unknown; isDeleted?: boolean },
  input: BodyMeasurementInput,
  value: number
) {
  // Manual wellness edits are the user's own writes, so they still apply.
  if ((input.source === 'manual_edit' || input.athleteEntry) && !input.keepUserEdits) return false

  // Only the athlete removes entries, here or by clearing the wellness value.
  if (entry.isDeleted) return true

  const metrics = entry.customMetrics as Record<string, unknown> | null
  if (metrics?.[USER_EDITED_KEY] !== true) return false

  // A correction holds against the values it replaced, not against a new reading.
  const previous = metrics[PREVIOUS_VALUES_KEY]
  return !Array.isArray(previous) || previous.includes(value)
}

const CORRECTABLE_FIELDS = { weight: 'weight', bodyFat: 'body_fat_pct' } as const

/**
 * The wellness days as the athlete left them in Measurements: a corrected measurement replaces the
 * value it corrected, a deleted one takes it away, and a moved one shows on its new day.
 */
export async function applyMeasurementCorrections<
  T extends { id: string; date: Date; weight?: number | null; bodyFat?: number | null }
>(userId: string, rows: T[], client: Prisma.TransactionClient = prisma): Promise<T[]> {
  if (!rows.some((row) => 'weight' in row || 'bodyFat' in row)) return rows

  const corrected = await client.bodyMeasurementEntry.findMany({
    where: {
      userId,
      sourceRefType: 'wellness',
      metricKey: { in: Object.values(CORRECTABLE_FIELDS) },
      OR: [{ isDeleted: true }, { customMetrics: { path: [USER_EDITED_KEY], equals: true } }]
    },
    orderBy: { updatedAt: 'desc' }
  })
  if (corrected.length === 0) return rows
  // Several sources can have recorded the same day.
  const others = await client.bodyMeasurementEntry.findMany({
    where: {
      userId,
      sourceRefType: 'wellness',
      sourceRefId: { in: [...new Set(corrected.flatMap((entry) => entry.sourceRefId ?? []))] },
      metricKey: { in: Object.values(CORRECTABLE_FIELDS) },
      isDeleted: false,
      id: { notIn: corrected.map((entry) => entry.id) }
    }
  })

  const isOnDay = (entry: BodyMeasurementEntry, date: Date) =>
    Math.floor(entry.recordedAt.getTime() / 86_400_000) === Math.floor(date.getTime() / 86_400_000)

  const resolve = (row: T, field: keyof typeof CORRECTABLE_FIELDS) => {
    const stored = row[field]
    const metricKey = CORRECTABLE_FIELDS[field]
    const movedHere = () =>
      corrected.find(
        (entry) =>
          entry.metricKey === metricKey &&
          !entry.isDeleted &&
          entry.sourceRefId !== row.id &&
          isOnDay(entry, row.date)
      )?.value
    if (stored == null) return movedHere() ?? stored
    // Older records hold 0 for "no weight".
    if (field === 'weight' && stored === 0) {
      const moved = movedHere()
      if (moved !== undefined) return moved
    }

    const value = roundToTwoDecimals(stored)
    const same = others.filter(
      (entry) =>
        entry.sourceRefId === row.id && entry.metricKey === metricKey && entry.value === value
    )
    // The athlete entered this value on the day itself, which is no part of the correction.
    if (same.some((entry) => isAthleteWrite(entry.source))) return stored

    const entry = corrected.find((candidate) => {
      if (candidate.sourceRefId !== row.id || candidate.metricKey !== metricKey) return false
      if (candidate.value === value) return true
      const previous = (candidate.customMetrics as Record<string, unknown> | null)?.[
        PREVIOUS_VALUES_KEY
      ]
      return Array.isArray(previous) && previous.includes(value)
    })
    if (!entry) return stored
    if (entry.isDeleted || !isOnDay(entry, row.date)) {
      // The stored reading left this day, so one that was moved here takes its place.
      return same.length > 0 ? stored : (movedHere() ?? null)
    }
    return entry.value === value ? stored : entry.value
  }

  return rows.map((row) => ({
    ...row,
    ...('weight' in row ? { weight: resolve(row, 'weight') } : {}),
    ...('bodyFat' in row ? { bodyFat: resolve(row, 'bodyFat') } : {})
  }))
}

/**
 * What the athlete moved in Measurements to days without a wellness record, one entry per day.
 * `applyMeasurementCorrections` covers the days that have one.
 */
export async function getMeasurementsOnOtherDays(
  userIds: string[],
  range: { startDate: Date; endDate: Date }
) {
  const dayOf = (date: Date) => new Date(Math.floor(date.getTime() / 86_400_000) * 86_400_000)
  const moved = await prisma.bodyMeasurementEntry.findMany({
    where: {
      userId: { in: userIds },
      sourceRefType: 'wellness',
      metricKey: { in: Object.values(CORRECTABLE_FIELDS) },
      isDeleted: false,
      value: { gt: 0 },
      recordedAt: {
        gte: dayOf(range.startDate),
        lt: new Date(dayOf(range.endDate).getTime() + 86_400_000)
      },
      customMetrics: { path: [USER_EDITED_KEY], equals: true }
    },
    orderBy: { updatedAt: 'desc' },
    select: { userId: true, recordedAt: true, metricKey: true, value: true }
  })
  if (moved.length === 0) return []

  const recorded = await prisma.wellness.findMany({
    where: {
      userId: { in: userIds },
      date: { in: moved.map((entry) => dayOf(entry.recordedAt)) }
    },
    select: { userId: true, date: true }
  })
  const keyOf = (userId: string, date: Date) => `${userId}:${dayOf(date).getTime()}`
  const recordedDays = new Set(recorded.map((row) => keyOf(row.userId, row.date)))

  const days = new Map<
    string,
    { userId: string; date: Date; weight: number | null; bodyFat: number | null }
  >()
  for (const entry of moved) {
    const key = keyOf(entry.userId, entry.recordedAt)
    if (recordedDays.has(key)) continue
    const day = days.get(key) ?? {
      userId: entry.userId,
      date: dayOf(entry.recordedAt),
      weight: null,
      bodyFat: null
    }
    const field = entry.metricKey === CORRECTABLE_FIELDS.weight ? 'weight' : 'bodyFat'
    day[field] ??= entry.value
    days.set(key, day)
  }
  return [...days.values()]
}

/** The wellness measurement that the athlete corrected or moved, of the newest day up to `day`. */
export function getLatestEditedMeasurement(userId: string, metricKey: string, day: Date) {
  return prisma.bodyMeasurementEntry.findFirst({
    where: {
      userId,
      sourceRefType: 'wellness',
      metricKey,
      isDeleted: false,
      recordedAt: { lt: new Date(day.getTime() + 86_400_000) },
      customMetrics: { path: [USER_EDITED_KEY], equals: true }
    },
    orderBy: { recordedAt: 'desc' },
    select: { recordedAt: true, value: true }
  })
}

function normalizeUnit(unit: string) {
  return unit.trim().toLowerCase()
}

export class MeasurementUnitError extends Error {}

function normalizeMetricUnit(value: number, unit: string, metricKey?: string) {
  const normalized = convertUnit(value, unit)

  // Weight is read as kilograms everywhere, so only mass units may be stored for it.
  if (metricKey === 'weight' && normalized.unit !== 'kg') {
    throw new MeasurementUnitError(`Unsupported unit for weight: ${unit}`)
  }

  if (metricKey === 'weight' && !(normalized.value > 0)) {
    throw new MeasurementUnitError('Weight must be greater than zero')
  }

  return normalized
}

/** For values the athlete types in; imports keep what the device sent. */
function assertPossibleValue(metricKey: string, value: number) {
  const field = MEASUREMENT_RANGE_FIELDS[metricKey]
  if (field && isOutOfRange(field, value)) throw new MeasurementUnitError(BODY_RANGE_ERRORS[field])
  if (!field && isImpossibleMeasurement(metricKey, value)) {
    throw new MeasurementUnitError(BODY_RANGE_ERRORS.measurement)
  }
}

function convertUnit(value: number, unit: string) {
  const normalizedUnit = normalizeUnit(unit)

  if (['kg', 'kilogram', 'kilograms'].includes(normalizedUnit)) {
    return { value: roundToTwoDecimals(value), unit: 'kg' }
  }

  if (['lb', 'lbs', 'pound', 'pounds'].includes(normalizedUnit)) {
    return { value: roundToTwoDecimals(value * LBS_TO_KG), unit: 'kg' }
  }

  if (['cm', 'centimeter', 'centimeters'].includes(normalizedUnit)) {
    return { value: roundToTwoDecimals(value), unit: 'cm' }
  }

  if (['in', 'inch', 'inches'].includes(normalizedUnit)) {
    return { value: roundToTwoDecimals(value * CM_PER_INCH), unit: 'cm' }
  }

  if (['pct', '%', 'percent', 'percentage'].includes(normalizedUnit)) {
    return { value: roundToTwoDecimals(value), unit: 'pct' }
  }

  throw new MeasurementUnitError(`Unsupported measurement unit: ${unit}`)
}

function buildReferenceWhere(input: BodyMeasurementInput) {
  if (!input.sourceRefType || !input.sourceRefId) return null

  return {
    userId: input.userId,
    metricKey: input.metricKey,
    source: input.source,
    sourceRefType: input.sourceRefType,
    sourceRefId: input.sourceRefId
  }
}

function extractRawNumber(
  rawJson: unknown,
  candidates: string[],
  nestedCandidates: Array<{ parent: string; keys: string[] }> = []
) {
  if (!rawJson || typeof rawJson !== 'object' || Array.isArray(rawJson)) return null

  const raw = rawJson as Record<string, unknown>

  for (const key of candidates) {
    const value = raw[key]
    if (typeof value === 'number' && Number.isFinite(value)) return value
  }

  for (const nested of nestedCandidates) {
    const parent = raw[nested.parent]
    if (!parent || typeof parent !== 'object' || Array.isArray(parent)) continue

    for (const key of nested.keys) {
      const value = (parent as Record<string, unknown>)[key]
      if (typeof value === 'number' && Number.isFinite(value)) return value
    }
  }

  return null
}

export function extractWellnessBodyMeasurements(wellness: WellnessMeasurementInput) {
  const measurements: Array<{
    metricKey: string
    value: number
    unit: string
  }> = []

  // Older records and some providers hold 0 for "no weight".
  if (wellness.weight != null && wellness.weight > 0) {
    measurements.push({
      metricKey: 'weight',
      value: wellness.weight,
      unit: 'kg'
    })
  }

  const bodyFat =
    wellness.bodyFat ??
    extractRawNumber(
      wellness.rawJson,
      ['bodyFat', 'BodyFat', 'fatRatio'],
      [{ parent: 'withings', keys: ['fatRatio'] }]
    )

  // The raw payload still holds a reading that the entry itself had to leave out.
  if (bodyFat != null && !isOutOfRange('bodyFat', bodyFat)) {
    measurements.push({
      metricKey: 'body_fat_pct',
      value: bodyFat,
      unit: 'pct'
    })
  }

  const muscleMass = extractRawNumber(
    wellness.rawJson,
    ['muscleMass', 'MuscleMass', 'muscle_mass', 'muscle_mass_kg', 'muscleMassKg'],
    [{ parent: 'withings', keys: ['muscleMass'] }]
  )

  if (muscleMass != null) {
    measurements.push({
      metricKey: 'muscle_mass_kg',
      value: muscleMass,
      unit: 'kg'
    })
  }

  const boneMass = extractRawNumber(
    wellness.rawJson,
    ['boneMass', 'BoneMass', 'bone_mass', 'bone_mass_kg', 'boneMassKg'],
    [{ parent: 'withings', keys: ['boneMass'] }]
  )

  if (boneMass != null) {
    measurements.push({
      metricKey: 'bone_mass_kg',
      value: boneMass,
      unit: 'kg'
    })
  }

  return measurements
}

export const bodyMeasurementService = {
  normalizeMetricUnit,
  assertPossibleValue,

  async recordEntry(
    input: BodyMeasurementInput,
    client: Prisma.TransactionClient = prisma,
    isRetry = false
  ): Promise<BodyMeasurementEntry> {
    const normalized = normalizeMetricUnit(input.value, input.unit, input.metricKey)
    const referenceWhere = buildReferenceWhere(input)

    if (referenceWhere) {
      const existing = await client.bodyMeasurementEntry.findFirst({
        where: referenceWhere
      })

      if (existing) {
        if (isLockedByUserEdit(existing, input, normalized.value)) return existing

        try {
          return await client.bodyMeasurementEntry.update({
            // `updatedAt` stops this write if the user edits the entry after the read above.
            where: { id: existing.id, updatedAt: existing.updatedAt },
            data: {
              recordedAt: input.recordedAt,
              value: normalized.value,
              unit: normalized.unit,
              displayName: input.displayName ?? existing.displayName,
              notes: input.notes ?? existing.notes,
              isDeleted: false,
              ...(existing.value !== normalized.value
                ? {
                    customMetrics: withPreviousValue(
                      existing.customMetrics,
                      existing.value
                    ) as Prisma.InputJsonObject
                  }
                : {})
            }
          })
        } catch (error) {
          if (isRetry || (error as { code?: string }).code !== 'P2025') throw error
          return this.recordEntry(input, client, true)
        }
      }
    }

    return client.bodyMeasurementEntry.create({
      data: {
        userId: input.userId,
        recordedAt: input.recordedAt,
        metricKey: input.metricKey,
        displayName: input.displayName ?? null,
        value: normalized.value,
        unit: normalized.unit,
        source: input.source,
        sourceRefType: input.sourceRefType ?? null,
        sourceRefId: input.sourceRefId ?? null,
        notes: input.notes ?? null
      }
    })
  },

  async recordProfileMetrics(
    userId: string,
    metrics: {
      weight?: number | null
      height?: number | null
    },
    recordedAt: Date = new Date()
  ) {
    const writes: Promise<unknown>[] = []

    if (metrics.weight != null && metrics.weight > 0) {
      writes.push(
        this.recordEntry({
          userId,
          recordedAt,
          metricKey: 'weight',
          value: metrics.weight,
          unit: 'kg',
          source: 'profile_manual'
        })
      )
    }

    if (metrics.height != null) {
      writes.push(
        this.recordEntry({
          userId,
          recordedAt,
          metricKey: 'height',
          value: metrics.height,
          unit: 'cm',
          source: 'profile_manual'
        })
      )
    }

    await Promise.all(writes)
  },

  async recordWellnessMetrics(
    userId: string,
    wellness: WellnessMeasurementInput,
    source: string,
    clearedMetricKeys: Array<'weight' | 'body_fat_pct'> = [],
    client: Prisma.TransactionClient = prisma
  ) {
    // PATCH clears retire the linked metric across its original and manual-edit sources.
    if (clearedMetricKeys.length > 0) {
      const linked = {
        userId,
        sourceRefType: 'wellness',
        metricKey: { in: clearedMetricKeys },
        isDeleted: false
      }
      await client.bodyMeasurementEntry.updateMany({
        where: { ...linked, sourceRefId: wellness.id },
        data: { isDeleted: true }
      })
      // Also what was moved here in Measurements from another day, and shows on this one
      const dayStart = new Date(wellness.date)
      dayStart.setUTCHours(0, 0, 0, 0)
      await client.bodyMeasurementEntry.updateMany({
        where: {
          ...linked,
          recordedAt: { gte: dayStart, lt: new Date(dayStart.getTime() + 86_400_000) },
          customMetrics: { path: [USER_EDITED_KEY], equals: true }
        },
        data: { isDeleted: true }
      })
    }
    const recordedAt = wellness.date
    const skippedMetricKeys = [
      ...clearedMetricKeys,
      ...(wellness.stored ? clearedBodyMetrics(wellness.stored) : [])
    ]
    const writes = extractWellnessBodyMeasurements(wellness)
      // An explicit clear wins over provider rawJson fallback for this operation.
      .filter((measurement) => !skippedMetricKeys.some((key) => key === measurement.metricKey))
      .map((measurement) =>
        this.recordEntry(
          {
            userId,
            recordedAt,
            metricKey: measurement.metricKey,
            value: measurement.value,
            unit: measurement.unit,
            source,
            sourceRefType: 'wellness',
            sourceRefId: wellness.id,
            athleteEntry: wellness.athleteEntry
          },
          client
        )
      )

    await Promise.all(writes)
  }
}
