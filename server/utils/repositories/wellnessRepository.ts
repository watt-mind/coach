import { isDeepStrictEqual } from 'node:util'
import { readinessOutOf, readinessScaleForSource } from '../../../shared/readiness'
import { getReadinessScale } from '../readiness-scale'
import { isBloodPressureSwapped } from '../../../shared/body-ranges'
import { impossibleWellnessError } from '../body-range-errors'
import { formatDateUTC } from '../date'
import { prisma } from '../db'
import { resetLaterAnalyses } from '../wellness-analysis-reset'
import { Prisma, type Wellness } from '@prisma/client'
import {
  getWellnessAnalysisInputs,
  getWellnessEventInputs,
  WELLNESS_ANALYSIS_INPUT_FIELDS
} from '../wellness'
import { normalizeWellnessFields } from '../wellnessNormalization'
import {
  PROVIDER_RAW_KEYS,
  athleteEditedFields,
  isAthleteWrite,
  keepRecoverySource,
  mergeSleep
} from '../wellness-edits'

function areEquivalentValues(left: unknown, right: unknown) {
  if (left instanceof Date && right instanceof Date) {
    return left.getTime() === right.getTime()
  }

  if (left === right) return true

  if (left == null || right == null) return left === right

  if (typeof left === 'object' && typeof right === 'object') {
    try {
      return JSON.stringify(left) === JSON.stringify(right)
    } catch {
      return false
    }
  }

  return false
}

const MAX_WRITE_ATTEMPTS = 8

/** Writers of the same day that retry at once would keep meeting each other. */
function waitBeforeRetry(attempt: number) {
  const longestMs = Math.min(10 * 2 ** attempt, 400)
  return new Promise((resolve) => setTimeout(resolve, Math.random() * longestMs))
}

function isWriteConflict(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    // The row was changed or removed since it was read, or another write created the day first.
    (error.code === 'P2025' || error.code === 'P2002')
  )
}

export interface WellnessUpsertOptions {
  /** Set to null when the provider's last record had a value and this one has none. */
  clearFields?: string[]
  initialRecord?: Wellness | null
  readinessScale?: string
  replaceRawJson?: boolean
  /** The athlete entered these values through a client that writes under another source. */
  athleteEntry?: boolean
  /** Refuse a pair of blood pressure values that cannot be right, instead of leaving it out. */
  rejectImpossible?: boolean
  /**
   * For values that were calculated from `initialRecord`: calculates them again from the row that
   * another write left behind. Null means that nothing is left to store.
   */
  rebuild?: (existing: Wellness | null) => Record<string, any> | null
  /** Gets the row that is about to be changed, on every attempt. When it throws, nothing is saved. */
  assertCurrent?: (existing: Wellness | null) => void
}

const PRESSURE_FIELDS = ['systolic', 'diastolic'] as const

/**
 * Each half of an incoming pair can fit the other one and still not the stored value that stays,
 * so the pair is checked as it would be stored. A stored odd pair is left alone.
 */
function impossiblePressure(existing: Wellness | null, data: Record<string, any>) {
  const isChanged = (field: (typeof PRESSURE_FIELDS)[number]) =>
    data[field] != null && data[field] !== existing?.[field]
  const merged = { ...existing, ...data }
  return isBloodPressureSwapped(merged.systolic, merged.diastolic)
    ? PRESSURE_FIELDS.filter(isChanged)
    : []
}

function nextUpdatedAt(updatedAt: Date) {
  // Prisma's @updatedAt may equal the one just read within the same millisecond.
  return new Date(Math.max(Date.now(), updatedAt.getTime() + 1))
}

function mergeWellness(
  existing: Wellness | null,
  createData: Prisma.WellnessUncheckedCreateInput,
  updateData: Prisma.WellnessUncheckedUpdateInput,
  source: string,
  options: WellnessUpsertOptions
) {
  // Some provider normalizers include a `source` field for traceability,
  // but Wellness model stores this as `lastSource` (not `source`).
  const { source: _createSource, ...rawCreateData } = (createData || {}) as Record<string, any>
  const { source: _updateSource, ...rawUpdateData } = (updateData || {}) as Record<string, any>
  const sanitizedCreateData = normalizeWellnessFields(rawCreateData)
  const sanitizedUpdateData = normalizeWellnessFields(rawUpdateData)

  const isAthlete = options.athleteEntry === true || isAthleteWrite(source)
  let sleep: ReturnType<typeof mergeSleep> = { isTakenOver: false, cleared: [] }
  let recoveryFields: string[] = []
  if (!existing && !isAthlete) {
    mergeSleep({}, sanitizedCreateData, source, false)
  }
  if (existing && !isAthlete) {
    if (source === 'garmin') {
      const hasSamples = (samples: unknown) =>
        samples &&
        typeof samples === 'object' &&
        !Array.isArray(samples) &&
        Object.values(samples).some(Number.isFinite)
      const previous = (existing.rawJson as Record<string, unknown> | null)
        ?.timeOffsetBodyBatteryValues
      if (
        hasSamples(previous) &&
        !hasSamples(sanitizedUpdateData.rawJson?.timeOffsetBodyBatteryValues)
      ) {
        delete sanitizedUpdateData.recoveryScore
        if (sanitizedUpdateData.rawJson)
          sanitizedUpdateData.rawJson = {
            ...sanitizedUpdateData.rawJson,
            timeOffsetBodyBatteryValues: previous
          }
      }
    }
    if (
      source === 'polar' &&
      sanitizedUpdateData.rawJson?.sleep_score == null &&
      (existing.rawJson as Record<string, unknown> | null)?.sleep_score != null
    )
      delete sanitizedUpdateData.sleepScore
    // An import leaves what the athlete entered or corrected alone, also a cleared value.
    const editedFields = athleteEditedFields(existing.history, existing)
    sleep = mergeSleep(existing, sanitizedUpdateData, source, editedFields.has('sleepSecs'))
    for (const field of editedFields) Reflect.deleteProperty(sanitizedUpdateData, field)
    recoveryFields = keepRecoverySource(existing, sanitizedUpdateData, source)
  }

  // If it exists, filter updateData to only include non-null values
  let finalUpdateData: Prisma.WellnessUncheckedUpdateInput = sanitizedUpdateData
  const changes: Record<string, { old: any; new: any }> = {}

  if (existing) {
    finalUpdateData = {}
    const clearFields = new Set(options.clearFields || [])
    const replaceRawJson = options.replaceRawJson === true
    const isRescaled = (key: string, value: unknown) =>
      key === 'readiness' &&
      typeof value === 'number' &&
      value <= 10 &&
      existing.readiness === value &&
      readinessOutOf(value, { ...existing, readinessScale: options.readinessScale }) !==
        readinessScaleForSource(source, options.readinessScale)
    for (const [key, value] of Object.entries(sanitizedUpdateData)) {
      // A value the provider never had was entered in Coach Watts and stays.
      const shouldClearField =
        sleep.cleared.includes(key) ||
        (clearFields.has(key) && (existing.rawJson as Record<string, any> | null)?.[key] != null)
      if (value !== null && value !== undefined) {
        // Special handling for rawJson: merge instead of replace if possible
        if (
          key === 'rawJson' &&
          typeof value === 'object' &&
          existing.rawJson &&
          typeof existing.rawJson === 'object'
        ) {
          const stored = Object.entries(existing.rawJson).filter(
            ([rawKey]) => !replaceRawJson || PROVIDER_RAW_KEYS.includes(rawKey)
          )
          ;(finalUpdateData as any)[key] = { ...Object.fromEntries(stored), ...value }
        } else {
          ;(finalUpdateData as any)[key] = value
        }

        // Track changes (skip rawJson, updatedAt, history, createdAt)
        if (
          !['rawJson', 'updatedAt', 'createdAt', 'history'].includes(key) &&
          (!areEquivalentValues((existing as any)[key], value) || isRescaled(key, value))
        ) {
          changes[key] = {
            old: (existing as any)[key],
            new: value
          }
        }
      } else if (shouldClearField) {
        ;(finalUpdateData as any)[key] = null

        if (
          !['rawJson', 'updatedAt', 'createdAt', 'history'].includes(key) &&
          !areEquivalentValues((existing as any)[key], null)
        ) {
          changes[key] = {
            old: (existing as any)[key],
            new: null
          }
        }
      }
    }
  }

  const written = (existing ? finalUpdateData : sanitizedCreateData) as Record<string, any>
  const impossible = impossiblePressure(existing, written)
  if (impossible.length > 0 && options.rejectImpossible) throw impossibleWellnessError(impossible)
  for (const field of impossible) {
    Reflect.deleteProperty(written, field)
    Reflect.deleteProperty(changes, field)
  }

  // Prepare History Entry
  const historyEntry = {
    timestamp: new Date().toISOString(),
    source,
    changes: existing ? changes : 'created',
    ...(options.athleteEntry ? { athleteEntry: true } : {}),
    // The setting can change later; what this readiness was out of cannot.
    ...(source === 'intervals' &&
    'readinessScale' in options &&
    (existing ? changes.readiness : sanitizedCreateData.readiness != null)
      ? { readinessOutOf: readinessScaleForSource(source, options.readinessScale) }
      : {}),
    ...(sleep.isTakenOver ? { sleepSource: source } : {}),
    ...(recoveryFields.length > 0 ? { recoveryFields } : {}),
    // A new record lists no changes, so name what the athlete entered.
    ...(!existing && isAthlete
      ? {
          changedFields: Object.entries(sanitizedCreateData)
            .filter(([key, value]) => value != null && !['userId', 'date', 'rawJson'].includes(key))
            .map(([key]) => key)
        }
      : {})
  }

  // Only add history if it's a new record OR there are actual changes
  let historyUpdate: any = undefined
  if (
    !existing ||
    sleep.isTakenOver ||
    recoveryFields.length > 0 ||
    Object.keys(changes).length > 0
  ) {
    const currentHistory = (existing?.history as any[]) || []
    historyUpdate = [...currentHistory, historyEntry]
  }

  if (historyUpdate) {
    ;(sanitizedCreateData as any).history = [historyEntry]
    ;(finalUpdateData as any).history = historyUpdate
    ;(sanitizedCreateData as any).lastSource = source
    ;(finalUpdateData as any).lastSource = source
  }

  // Stored advice no longer describes the record once one of its inputs changes. Another writer
  // alone is no change: with two providers, the last source alternates at every sync.
  const updated = { ...existing, ...finalUpdateData } as Wellness
  if (
    existing &&
    (getWellnessAnalysisInputs({ ...existing, readinessScale: options.readinessScale }) !==
      getWellnessAnalysisInputs({
        ...updated,
        readinessScale: options.readinessScale,
        lastSource: existing.lastSource
      }) ||
      (isAthlete && getWellnessEventInputs(existing) !== getWellnessEventInputs(updated)))
  ) {
    Object.assign(finalUpdateData, {
      aiAnalysisJson: Prisma.DbNull,
      aiAnalysisStatus: 'NOT_STARTED',
      aiAnalyzedAt: null
    })
  }

  return {
    // What the athlete changed on this day, for the analyses of the days after it
    athleteChange: isAthlete
      ? {
          fields: existing ? Object.keys(changes) : (historyEntry.changedFields ?? []),
          events: getWellnessEventInputs(existing ?? {}) !== getWellnessEventInputs(updated)
        }
      : null,
    create: sanitizedCreateData as Prisma.WellnessUncheckedCreateInput,
    update: finalUpdateData,
    isChanged:
      !existing || Object.keys(changes).some((key) => WELLNESS_ANALYSIS_INPUT_FIELDS.includes(key))
  }
}

export const wellnessRepository = {
  async getRawReadiness(userId: string, startDate: Date, endDate: Date) {
    return prisma.$queryRaw<{ readiness: unknown }[]>`
      SELECT "rawJson"->'readiness' AS "readiness"
      FROM "Wellness"
      WHERE "userId" = ${userId} 
        AND "date" BETWEEN ${formatDateUTC(startDate)}::date AND ${formatDateUTC(endDate)}::date
      ORDER BY "date" DESC
    `
  },

  /**
   * Get wellness entries for a user
   */
  async getForUser(
    userId: string,
    options: {
      startDate?: Date
      endDate?: Date
      limit?: number
      offset?: number
      orderBy?: Prisma.WellnessOrderByWithRelationInput
      select?: Prisma.WellnessSelect
      where?: Prisma.WellnessWhereInput
    } = {}
  ) {
    const where: Prisma.WellnessWhereInput = {
      userId,
      date: {
        gte: options.startDate,
        lte: options.endDate
      },
      ...options.where
    }

    return prisma.wellness.findMany({
      where,
      take: options.limit,
      skip: options.offset,
      orderBy: options.orderBy || { date: 'desc' },
      select: options.select
    })
  },

  /**
   * Get wellness entry by date for a user
   */
  async getByDate(userId: string, date: Date) {
    return prisma.wellness.findUnique({
      where: {
        userId_date: {
          userId,
          date
        }
      }
    })
  },

  /**
   * Get a single wellness entry by ID
   */
  async getById(id: string, userId: string) {
    return prisma.wellness
      .findUnique({
        where: { id }
      })
      .then((wellness) => {
        if (wellness && wellness.userId === userId) {
          return wellness
        }
        return null
      })
  },

  /**
   * Get total count of wellness entries for a user
   */
  async count(
    userId: string,
    options: {
      startDate?: Date
      endDate?: Date
    } = {}
  ) {
    const where: Prisma.WellnessWhereInput = {
      userId,
      date: {
        gte: options.startDate,
        lte: options.endDate
      }
    }

    return prisma.wellness.count({ where })
  },

  /**
   * Get the most recent wellness entry for a user
   */
  async getMostRecent(userId: string) {
    return prisma.wellness.findFirst({
      where: {
        userId
      },
      orderBy: { date: 'desc' }
    })
  },

  /**
   * Find first wellness record matching criteria
   */
  async findFirst(
    userId: string,
    options: {
      date?: Date
      select?: Prisma.WellnessSelect
    } = {}
  ) {
    return prisma.wellness.findFirst({
      where: {
        userId,
        date: options.date
      },
      select: options.select
    })
  },

  /**
   * Records that the provider sent a later revision of `existing` with the values it already had,
   * so that an older revision arriving afterwards is still recognised as older. Returns false when
   * the row has changed since it was read: its values may then be others.
   */
  async advanceRevision(existing: Wellness, updated: string) {
    const raw = existing.rawJson as Record<string, unknown> | null
    if (!raw || Date.parse(String(raw.updated)) >= Date.parse(updated)) return true
    const { count } = await prisma.wellness.updateMany({
      where: { id: existing.id, updatedAt: existing.updatedAt },
      data: {
        rawJson: { ...raw, updated } as Prisma.InputJsonObject,
        updatedAt: nextUpdatedAt(existing.updatedAt)
      }
    })
    return count > 0
  },

  /** Stores a synced weight on its day, unless the athlete entered or corrected that day's weight. */
  async saveSyncedWeight(userId: string, date: Date, weight: number) {
    for (let attempt = 1; ; attempt++) {
      const existing = await prisma.wellness.findUnique({
        where: { userId_date: { userId, date } },
        select: { id: true, weight: true, history: true, updatedAt: true }
      })
      if (existing?.weight === weight) return
      if (athleteEditedFields(existing?.history, existing).has('weight')) return
      try {
        if (existing) {
          await prisma.wellness.update({
            where: { id: existing.id, updatedAt: existing.updatedAt },
            data: { weight, updatedAt: nextUpdatedAt(existing.updatedAt) }
          })
        } else {
          await prisma.wellness.create({ data: { userId, date, weight } })
        }
        return
      } catch (error) {
        if (attempt === MAX_WRITE_ATTEMPTS || !isWriteConflict(error)) throw error
        await waitBeforeRetry(attempt)
      }
    }
  },

  /**
   * Stores a weight the athlete typed on its day. Imports leave it, and an analysis written with
   * another weight is dropped.
   */
  async saveEnteredWeight(userId: string, date: Date, weight: number) {
    for (let attempt = 1; ; attempt++) {
      const existing = await prisma.wellness.findUnique({
        where: { userId_date: { userId, date } },
        select: { id: true, weight: true, history: true, updatedAt: true }
      })
      const isChanged = existing?.weight !== weight
      if (!isChanged && athleteEditedFields(existing?.history, existing).has('weight')) return
      const entry = {
        timestamp: new Date().toISOString(),
        source: 'manual_edit',
        changedFields: ['weight'],
        changes: { weight: { old: existing?.weight ?? null, new: weight } }
      }
      try {
        if (existing) {
          await prisma.wellness.update({
            where: { id: existing.id, updatedAt: existing.updatedAt },
            data: {
              weight,
              history: [...(Array.isArray(existing.history) ? existing.history : []), entry],
              updatedAt: nextUpdatedAt(existing.updatedAt),
              ...(isChanged
                ? {
                    aiAnalysisJson: Prisma.DbNull,
                    aiAnalysisStatus: 'NOT_STARTED',
                    aiAnalyzedAt: null
                  }
                : {})
            }
          })
        } else {
          await prisma.wellness.create({ data: { userId, date, weight, history: [entry] } })
        }
        return
      } catch (error) {
        if (attempt === MAX_WRITE_ATTEMPTS || !isWriteConflict(error)) throw error
        await waitBeforeRetry(attempt)
      }
    }
  },

  /**
   * Upsert a wellness entry with smart merging
   * Only updates fields that are non-null in the updateData to prevent overwriting existing data with nulls
   * Tracks history of changes. When another write gets in between, the merge starts again from
   * the row that write left behind. `isChanged` tells that a value the coach reads is new or other.
   */
  async upsert(
    userId: string,
    date: Date,
    createData: Prisma.WellnessUncheckedCreateInput,
    updateData: Prisma.WellnessUncheckedUpdateInput,
    source: string = 'unknown',
    options: WellnessUpsertOptions = {}
  ) {
    for (let attempt = 1; ; attempt++) {
      const existing =
        attempt === 1 && options.initialRecord !== undefined
          ? options.initialRecord
          : await prisma.wellness.findUnique({
              where: { userId_date: { userId, date } }
            })
      options.assertCurrent?.(existing)
      if (attempt > 1 && options.rebuild) {
        const rebuilt = options.rebuild(existing)
        if (!rebuilt && existing) {
          return { record: existing, isChanged: false, isNew: false, stale: true }
        }
        if (rebuilt) {
          createData = rebuilt as Prisma.WellnessUncheckedCreateInput
          updateData = rebuilt as Prisma.WellnessUncheckedUpdateInput
        }
      }
      // A sync fetches its days ahead, so a webhook can store a later revision before it gets there.
      if (existing && source === 'intervals') {
        const revision = (raw: unknown) =>
          Date.parse((raw as { updated?: string } | null)?.updated ?? '')
        if (revision(existing.rawJson) > revision(updateData.rawJson)) {
          return { record: existing, isChanged: false, isNew: false, stale: true }
        }
      }
      // Intervals already supplies its setting, including an unset default.
      if (
        !('readinessScale' in options) &&
        typeof updateData.readiness === 'number' &&
        updateData.readiness <= 10 &&
        updateData.readiness === existing?.readiness
      ) {
        options = { ...options, readinessScale: (await getReadinessScale(userId)) ?? undefined }
      }
      const { create, update, isChanged, athleteChange } = mergeWellness(
        existing,
        createData,
        updateData,
        source,
        options
      )
      if (
        existing &&
        (options.replaceRawJson || options.initialRecord !== undefined) &&
        !isChanged &&
        Object.entries(update).every(([key, value]) =>
          isDeepStrictEqual(existing[key as keyof Wellness], value)
        )
      ) {
        return { record: existing, isChanged: false, isNew: false }
      }
      try {
        const record = existing
          ? await prisma.wellness.update({
              where: { id: existing.id, updatedAt: existing.updatedAt },
              data: {
                ...update,
                updatedAt: nextUpdatedAt(existing.updatedAt)
              }
            })
          : await prisma.wellness.create({ data: create })
        if (athleteChange) {
          await resetLaterAnalyses(userId, [date], athleteChange.fields, athleteChange.events)
        }
        return { record, isNew: !existing, isChanged }
      } catch (error) {
        if (attempt === MAX_WRITE_ATTEMPTS || !isWriteConflict(error)) throw error
        await waitBeforeRetry(attempt)
      }
    }
  }
}
