import { isDeepStrictEqual } from 'node:util'
import { prisma } from '../db'
import { Prisma, type Nutrition } from '@prisma/client'
import { INTAKE_FIELDS } from '../../../shared/nutrition-intake'
import { isAnalysisInProgress } from '../../../shared/analysis-status'
import { hasChangedTargets } from '../nutrition/analysis-targets'

/** Sentinel returned by `updateWithVersionCheck` when the row changed since it was read. */
export const CONCURRENT_UPDATE_CONFLICT = Symbol('CONCURRENT_UPDATE_CONFLICT')

/** An analysis and its scores describe the intake they were made from. */
const CLEARED_ANALYSIS = {
  aiAnalysis: null,
  aiAnalysisJson: Prisma.DbNull,
  aiAnalysisStatus: 'NOT_STARTED',
  aiAnalyzedAt: null,
  overallScore: null,
  macroBalanceScore: null,
  qualityScore: null,
  adherenceScore: null,
  hydrationScore: null,
  nutritionalBalanceExplanation: null,
  calorieAdherenceExplanation: null,
  macroDistributionExplanation: null,
  hydrationStatusExplanation: null,
  timingOptimizationExplanation: null
}

/** Imported food stored before it had a `name` holds the same text as its product name only. */
const withName = (items: unknown) =>
  Array.isArray(items)
    ? items.map((item) =>
        item?.product_name && item.name === undefined ? { ...item, name: item.product_name } : item
      )
    : items

/** Whether writing `next` over `prev` leaves the logged intake as it is. */
function isSameIntake(next: unknown, prev: unknown) {
  if (prev === undefined) return false
  // Int columns store a fraction as a whole number
  if (typeof next === 'number' && typeof prev === 'number' && Number.isInteger(prev)) {
    return Math.abs(next - prev) < 1
  }
  // Stored JSON has no undefined values, and its object keys in any order
  return isDeepStrictEqual(withName(JSON.parse(JSON.stringify(next))), withName(prev))
}

/** What `markAnalysisOutdated` does, for a write that is guarded by the version of `stored`. */
function outdatedAnalysis(stored: Partial<Nutrition>) {
  if (stored.aiAnalysisStatus === 'COMPLETED' || stored.aiAnalysisStatus === 'PROCESSING') {
    return { ...CLEARED_ANALYSIS, aiAnalysisStatus: 'OUTDATED' }
  }
  if (!stored.aiAnalyzedAt) return {}
  const { aiAnalysisStatus: _status, ...cleared } = CLEARED_ANALYSIS
  return cleared
}

/**
 * Adds to a write what it does to the analysis of the day. Without the stored row every write of an
 * intake field counts as a change, and new targets are not noticed.
 */
function clearStaleAnalysis<T extends object>(data: T, stored?: object) {
  const isIntakeChanged = INTAKE_FIELDS.some((field) => {
    const next = (data as Record<string, unknown>)[field]
    return (
      next !== undefined &&
      !isSameIntake(next, (stored as Record<string, unknown> | undefined)?.[field])
    )
  })
  if (isIntakeChanged) return { ...data, ...CLEARED_ANALYSIS }
  if (!stored) return data

  const written = Object.fromEntries(
    Object.entries(data).filter(([, value]) => value !== undefined)
  )
  return hasChangedTargets(stored, { ...stored, ...written })
    ? { ...data, ...outdatedAnalysis(stored) }
    : data
}

export const nutritionRepository = {
  /**
   * Get nutrition entries for a user
   */
  async getForUser(
    userId: string,
    options: {
      startDate?: Date
      endDate?: Date
      limit?: number
      offset?: number
      orderBy?: Prisma.NutritionOrderByWithRelationInput
      select?: Prisma.NutritionSelect
      where?: Prisma.NutritionWhereInput
    } = {}
  ) {
    const where: Prisma.NutritionWhereInput = {
      userId,
      date: {
        gte: options.startDate,
        lte: options.endDate
      },
      ...options.where
    }

    return prisma.nutrition.findMany({
      where,
      take: options.limit,
      skip: options.offset,
      orderBy: options.orderBy || { date: 'desc' },
      select: options.select
    })
  },

  /**
   * Get a single nutrition entry by ID
   */
  async getByIdInternal(nutritionId: string) {
    return prisma.nutrition.findUnique({
      where: { id: nutritionId }
    })
  },

  /**
   * Get a single nutrition entry by ID, ensuring it belongs to the user
   */
  async getById(nutritionId: string, userId: string) {
    return prisma.nutrition
      .findUnique({
        where: {
          id: nutritionId
        }
      })
      .then((nutrition) => {
        if (nutrition && nutrition.userId === userId) {
          return nutrition
        }
        return null
      })
  },

  /**
   * Get nutrition entry by date for a user
   */
  async getByDate(userId: string, date: Date, client: Prisma.TransactionClient = prisma) {
    return client.nutrition.findUnique({
      where: {
        userId_date: {
          userId,
          date
        }
      }
    })
  },

  /**
   * Get total count of nutrition entries for a user
   */
  async count(
    userId: string,
    options: {
      startDate?: Date
      endDate?: Date
      where?: Prisma.NutritionWhereInput
    } = {}
  ) {
    const where: Prisma.NutritionWhereInput = {
      userId,
      date: {
        gte: options.startDate,
        lte: options.endDate
      },
      ...options.where
    }

    return prisma.nutrition.count({ where })
  },

  /**
   * Get the most recent nutrition entry for a user
   */
  async getMostRecent(userId: string) {
    return prisma.nutrition.findFirst({
      where: {
        userId
      },
      orderBy: { date: 'desc' }
    })
  },

  /**
   * Get nutrition entries pending analysis
   */
  async getPendingAnalysis(userId: string, endDate?: Date) {
    return prisma.nutrition.findMany({
      where: {
        userId,
        date: endDate ? { lte: endDate } : undefined,
        OR: [
          { aiAnalysisStatus: null },
          { aiAnalysisStatus: 'NOT_STARTED' },
          { aiAnalysisStatus: 'PENDING' },
          // Its run may have died; the claim leaves out the ones that are still working
          { aiAnalysisStatus: 'PROCESSING' },
          { aiAnalysisStatus: 'FAILED' },
          { aiAnalysisStatus: 'QUOTA_EXCEEDED' },
          { aiAnalysisStatus: 'OUTDATED' }
        ]
      },
      select: {
        id: true,
        date: true,
        aiAnalysisStatus: true,
        updatedAt: true
      },
      orderBy: {
        date: 'desc'
      }
    })
  },

  /**
   * Marks an entry as PENDING, so that several requests queue one job. Returns false when its
   * analysis is in progress or another request claimed it first. An analysis that has been quiet
   * for long has lost its job and can be claimed again.
   */
  async claimAnalysis(entry: {
    id: string
    aiAnalysisStatus: string | null
    updatedAt: Date
  }): Promise<boolean> {
    const { id, aiAnalysisStatus, updatedAt } = entry
    if (isAnalysisInProgress(aiAnalysisStatus, updatedAt)) return false

    const isInterrupted = aiAnalysisStatus === 'PENDING' || aiAnalysisStatus === 'PROCESSING'
    const { count } = await prisma.nutrition.updateMany({
      // Of two restarts of an interrupted analysis, only the first still finds this time
      where: { id, aiAnalysisStatus, ...(isInterrupted ? { updatedAt } : {}) },
      data: { aiAnalysisStatus: 'PENDING' }
    })
    return count > 0
  },

  /**
   * Create a new nutrition entry
   */
  async create(
    data: Prisma.NutritionUncheckedCreateInput,
    client: Prisma.TransactionClient = prisma
  ) {
    return client.nutrition.create({
      data
    })
  },

  /**
   * Update a nutrition entry by ID
   */
  async update(id: string, data: Prisma.NutritionUpdateInput) {
    return prisma.nutrition.update({
      where: { id },
      data
    })
  },

  /**
   * Update a nutrition entry with an optimistic concurrency check.
   *
   * The caller must pass the `updatedAt` value it originally read the row with.
   * The write is executed inside a transaction and its `where` clause includes
   * that `updatedAt`, so if another request modified the row in between, zero
   * rows match and Prisma raises `P2025` ("record not found"). We translate that
   * into a `CONCURRENT_UPDATE_CONFLICT` sentinel instead of throwing, so callers
   * can surface a clear 409 rather than silently losing the concurrent write.
   *
   * All item mutations (add/update/delete/move) should merge every field they
   * intend to change — meal arrays and recalculated totals alike — into a
   * single `data` payload passed here, so the entire mutation lands in one
   * atomic statement instead of a sequence of separate reads/writes that a
   * concurrent request could interleave with.
   */
  async updateWithVersionCheck(
    id: string,
    expectedUpdatedAt: Date,
    data: Prisma.NutritionUpdateInput,
    client?: Prisma.TransactionClient,
    /**
     * The row as it was read. With it, a write that leaves the intake as it is keeps the analysis,
     * and one that changes the targets makes it outdated.
     */
    stored?: object
  ) {
    const update = (tx: Prisma.TransactionClient) =>
      tx.nutrition.update({
        where: { id, updatedAt: expectedUpdatedAt },
        data: {
          ...clearStaleAnalysis(data, stored),
          // Prisma @updatedAt may equal the snapshot within the same millisecond.
          // Advance in the guarded statement, even if the clock moved backwards.
          updatedAt: new Date(Math.max(Date.now(), expectedUpdatedAt.getTime() + 1))
        }
      })
    try {
      return await (client ? update(client) : prisma.$transaction(update))
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        return CONCURRENT_UPDATE_CONFLICT
      }
      throw error
    }
  },

  /** Persist a merged upload only if its snapshot is still current, including absence. */
  async saveWithVersionCheck(
    userId: string,
    date: Date,
    snapshot: { id: string; updatedAt: Date } | null,
    data: Prisma.NutritionUncheckedUpdateInput,
    source?: string | null
  ) {
    try {
      if (!snapshot) {
        // A unique (userId, date) constraint arbitrates concurrent first uploads.
        return await prisma.nutrition.create({
          data: {
            ...data,
            userId,
            date,
            sourcePrecedence: source
          } as Prisma.NutritionUncheckedCreateInput
        })
      }
      return await prisma.nutrition.update({
        where: { id: snapshot.id, userId, date, updatedAt: snapshot.updatedAt },
        data: {
          ...clearStaleAnalysis(data, snapshot),
          sourcePrecedence: source,
          // Ensure a successful upload invalidates its snapshot even within one millisecond.
          updatedAt: new Date(Math.max(Date.now(), snapshot.updatedAt.getTime() + 1))
        }
      })
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === (snapshot ? 'P2025' : 'P2002')
      ) {
        return CONCURRENT_UPDATE_CONFLICT
      }
      throw error
    }
  },

  /**
   * Update analysis status
   */
  async updateStatus(id: string, status: string) {
    return prisma.nutrition.update({
      where: { id },
      data: { aiAnalysisStatus: status }
    })
  },

  /**
   * Update the analysis of an entry whose analysis status is still one of `statuses`.
   * `where` can hold what the analysis was made from. Returns whether it was updated.
   */
  async updateAnalysis(
    id: string,
    statuses: string[],
    data: Prisma.NutritionUpdateManyMutationInput,
    where?: Prisma.NutritionWhereInput
  ): Promise<boolean> {
    const { count } = await prisma.nutrition.updateMany({
      where: { ...where, id, aiAnalysisStatus: { in: statuses } },
      data
    })
    return count > 0
  },

  /**
   * Takes back an analysis whose targets, training or notes changed. Unlike the NOT_STARTED of a day
   * with other food, this status does not make the next import start a new analysis.
   */
  async markAnalysisOutdated(id: string, statuses = ['COMPLETED', 'PROCESSING']): Promise<boolean> {
    const isOutdated = await this.updateAnalysis(id, statuses, {
      ...CLEARED_ANALYSIS,
      aiAnalysisStatus: 'OUTDATED'
    })
    if (!isOutdated) {
      // An earlier analysis that a failed or waiting one has not replaced yet
      const { aiAnalysisStatus: _status, ...cleared } = CLEARED_ANALYSIS
      await prisma.nutrition.updateMany({
        where: {
          id,
          aiAnalyzedAt: { not: null },
          aiAnalysisStatus: { notIn: ['COMPLETED', 'PROCESSING'] }
        },
        data: cleared
      })
    }
    return isOutdated
  },

  /**
   * Update many nutrition entries
   */
  async updateMany(
    where: Prisma.NutritionWhereInput,
    data: Prisma.NutritionUpdateManyMutationInput
  ) {
    return prisma.nutrition.updateMany({
      where,
      data
    })
  },

  /**
   * Upsert a nutrition entry
   * Returns the record and a boolean indicating if it was created (isNew)
   */
  async upsert(
    userId: string,
    date: Date,
    createData: Prisma.NutritionUncheckedCreateInput,
    updateData: Prisma.NutritionUncheckedUpdateInput,
    source?: string
  ) {
    const existing = await this.getByDate(userId, date)

    // Ensure source is set in the data if provided
    if (source) {
      ;(createData as any).sourcePrecedence = source
      ;(updateData as any).sourcePrecedence = source
    }

    const record = await prisma.nutrition.upsert({
      where: {
        userId_date: {
          userId,
          date
        }
      },
      create: createData,
      update: updateData
    })

    return {
      record,
      isNew: !existing
    }
  }
}
