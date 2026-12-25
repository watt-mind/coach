import { prisma } from '../db'
import { Prisma } from '@prisma/client'
import { getWellnessAnalysisInputs } from '../wellness'
import { normalizeWellnessFields } from '../wellnessNormalization'
import { athleteEditedFields, isAthleteWrite } from '../wellness-edits'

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

export const wellnessRepository = {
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
   * Upsert a wellness entry with smart merging
   * Only updates fields that are non-null in the updateData to prevent overwriting existing data with nulls
   * Tracks history of changes
   */
  async upsert(
    userId: string,
    date: Date,
    createData: Prisma.WellnessUncheckedCreateInput,
    updateData: Prisma.WellnessUncheckedUpdateInput,
    source: string = 'unknown',
    options: {
      /** Set to null when the provider's last record had a value and this one has none. */
      clearFields?: string[]
      replaceRawJson?: boolean
      /** The athlete entered these values through a client that writes under another source. */
      athleteEntry?: boolean
    } = {}
  ) {
    // Some provider normalizers include a `source` field for traceability,
    // but Wellness model stores this as `lastSource` (not `source`).
    const { source: _createSource, ...rawCreateData } = (createData || {}) as Record<string, any>
    const { source: _updateSource, ...rawUpdateData } = (updateData || {}) as Record<string, any>
    const sanitizedCreateData = normalizeWellnessFields(rawCreateData)
    const sanitizedUpdateData = normalizeWellnessFields(rawUpdateData)

    // 1. Fetch existing record
    const existing = await prisma.wellness.findUnique({
      where: {
        userId_date: {
          userId,
          date
        }
      }
    })

    const isAthlete = options.athleteEntry === true || isAthleteWrite(source)
    // An import leaves what the athlete entered or corrected alone, also a cleared value.
    if (!isAthlete) {
      for (const field of athleteEditedFields(existing?.history)) {
        Reflect.deleteProperty(sanitizedUpdateData, field)
      }
    }

    // 2. If it exists, filter updateData to only include non-null values
    let finalUpdateData: Prisma.WellnessUncheckedUpdateInput = sanitizedUpdateData
    const changes: Record<string, { old: any; new: any }> = {}

    if (existing) {
      finalUpdateData = {}
      const clearFields = new Set(options.clearFields || [])
      const replaceRawJson = options.replaceRawJson === true
      for (const [key, value] of Object.entries(sanitizedUpdateData)) {
        // A value the provider never had was entered in Coach Watts and stays.
        const shouldClearField =
          clearFields.has(key) && (existing.rawJson as Record<string, any> | null)?.[key] != null
        if (value !== null && value !== undefined) {
          // Special handling for rawJson: merge instead of replace if possible
          if (
            key === 'rawJson' &&
            !replaceRawJson &&
            typeof value === 'object' &&
            existing.rawJson &&
            typeof existing.rawJson === 'object'
          ) {
            ;(finalUpdateData as any)[key] = { ...(existing.rawJson as any), ...value }
          } else {
            ;(finalUpdateData as any)[key] = value
          }

          // Track changes (skip rawJson, updatedAt, history, createdAt)
          if (
            !['rawJson', 'updatedAt', 'createdAt', 'history'].includes(key) &&
            !areEquivalentValues((existing as any)[key], value)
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

    // Stored advice no longer describes the record once one of its inputs changes.
    if (
      existing &&
      getWellnessAnalysisInputs(existing) !==
        getWellnessAnalysisInputs({ ...existing, ...finalUpdateData })
    ) {
      Object.assign(finalUpdateData, {
        aiAnalysisJson: Prisma.DbNull,
        aiAnalysisStatus: 'NOT_STARTED',
        aiAnalyzedAt: null
      })
    }

    // 3. Prepare History Entry
    const historyEntry = {
      timestamp: new Date().toISOString(),
      source,
      changes: existing ? changes : 'created',
      ...(options.athleteEntry ? { athleteEntry: true } : {}),
      // A new record lists no changes, so name what the athlete entered.
      ...(!existing && isAthlete
        ? {
            changedFields: Object.entries(sanitizedCreateData)
              .filter(
                ([key, value]) => value != null && !['userId', 'date', 'rawJson'].includes(key)
              )
              .map(([key]) => key)
          }
        : {})
    }

    // Only add history if it's a new record OR there are actual changes
    let historyUpdate: any = undefined
    if (!existing || Object.keys(changes).length > 0) {
      const currentHistory = (existing?.history as any[]) || []
      historyUpdate = [...currentHistory, historyEntry]
    }

    if (historyUpdate) {
      ;(sanitizedCreateData as any).history = [historyEntry]
      ;(finalUpdateData as any).history = historyUpdate
      ;(sanitizedCreateData as any).lastSource = source
      ;(finalUpdateData as any).lastSource = source
    }

    return {
      record: await prisma.wellness.upsert({
        where: {
          userId_date: {
            userId,
            date
          }
        },
        create: sanitizedCreateData as Prisma.WellnessUncheckedCreateInput,
        update: finalUpdateData
      }),
      isNew: !existing
    }
  }
}
