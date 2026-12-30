import { prisma } from '../db'
import { WITHOUT_ANALYSIS_SCORES } from '../../../shared/analysis-status'
import type { Prisma, Workout } from '@prisma/client'
import { queueWorkoutInsightEmail } from '../workout-insight-email'
import { publishActivityEvent } from '../activity-realtime'
import {
  allowAutoLinkForCopies,
  assertSameDayAsPlan,
  publishLinkEvents,
  resetPlanWithoutActivities,
  unlinkMovedWorkout
} from '../planned-workout-linking'
import {
  recalculateStressAfterMove,
  scheduleStressRecalculation
} from '../calculate-workout-stress'
import { refreshCopiedLoad } from '../merge-record'
import { promoteBestDuplicate } from '../duplicate-promotion'
import { discardAdherenceIfRemeasured, isAnalyzedDifferently } from '../outdated-adherence'
import { hasEditedTss, isEstimatedTSS, keepManualEdits } from '../workout-edits'
import { assertSessionAction } from '../planned-session-action'
import { lockUser, USER_LOCK_TRANSACTION } from '../user-lock'
import { lockImportedWorkout } from '../lock-imported-workout'
import { withoutImpossibleValues } from '../impossible-import-values'
import { pbDetectionService } from '../services/pbDetectionService'

export const workoutRepository = {
  /**
   * Get workouts for a user with standard filters
   * Automatically excludes duplicates unless strictly requested
   */
  async getForUser(
    userId: string,
    options: {
      startDate?: Date
      endDate?: Date
      tags?: string[]
      limit?: number
      offset?: number
      includeDuplicates?: boolean
      orderBy?: Prisma.WorkoutOrderByWithRelationInput
      include?: Prisma.WorkoutInclude
      select?: Prisma.WorkoutSelect
      where?: Prisma.WorkoutWhereInput
    } = {}
  ) {
    const where: Prisma.WorkoutWhereInput = {
      userId,
      // Default to hiding duplicates unless explicitly requested
      // We don't hide duplicates by default here because the UI handles duplication visualization (e.g. merging)
      // And we might want to see all workouts to debug why they are not showing up.
      // Wait, the repository pattern document says "Defaults to hiding duplicates".
      // Let's stick to the pattern but ensure we can see them if we want.
      isDuplicate: options.includeDuplicates ? undefined : false,
      date: {
        gte: options.startDate,
        lte: options.endDate
      },
      tags: options.tags?.length ? { hasSome: options.tags } : undefined,
      ...options.where
    }

    // Offset pages need a unique tie-breaker, or rows with equal dates can move between pages.
    const defaultOrderBy: Prisma.WorkoutOrderByWithRelationInput[] | { date: 'desc' } =
      options.offset === undefined ? { date: 'desc' } : [{ date: 'desc' }, { id: 'desc' }]

    // Prisma doesn't allow both include and select
    if (options.select) {
      return prisma.workout.findMany({
        where,
        take: options.limit,
        skip: options.offset,
        orderBy: options.orderBy || defaultOrderBy,
        select: options.select
      })
    }

    return prisma.workout.findMany({
      where,
      take: options.limit,
      skip: options.offset,
      orderBy: options.orderBy || defaultOrderBy,
      include: options.include
    })
  },

  /**
   * Get workouts for multiple users (useful for coaches)
   */
  async getForUsers(
    userIds: string[],
    options: {
      startDate?: Date
      endDate?: Date
      limit?: number
      orderBy?: Prisma.WorkoutOrderByWithRelationInput
      include?: Prisma.WorkoutInclude
      select?: Prisma.WorkoutSelect
    } = {}
  ) {
    const query = {
      where: {
        userId: { in: userIds },
        isDuplicate: false,
        date: {
          gte: options.startDate,
          lte: options.endDate
        }
      },
      take: options.limit,
      orderBy: options.orderBy || { date: 'desc' }
    } satisfies Prisma.WorkoutFindManyArgs
    return options.select
      ? prisma.workout.findMany({ ...query, select: options.select })
      : prisma.workout.findMany({ ...query, include: options.include })
  },

  /**
   * Get a single workout by ID, ensuring it belongs to the user
   */
  async getById(
    workoutId: string,
    userId: string,
    options: {
      include?: Prisma.WorkoutInclude
      select?: Prisma.WorkoutSelect
    } = {}
  ) {
    const where: Prisma.WorkoutWhereInput = {
      id: workoutId,
      userId
    }

    if (options.select) {
      return prisma.workout.findFirst({
        where,
        select: options.select
      })
    }

    return prisma.workout.findFirst({
      where,
      include: options.include
    })
  },

  /**
   * Get total count of workouts for a user
   */
  async count(
    userId: string,
    options: {
      startDate?: Date
      endDate?: Date
      tags?: string[]
      includeDuplicates?: boolean
      where?: Prisma.WorkoutWhereInput
    } = {}
  ) {
    const where: Prisma.WorkoutWhereInput = {
      userId,
      isDuplicate: options.includeDuplicates ? undefined : false,
      date: {
        gte: options.startDate,
        lte: options.endDate
      },
      tags: options.tags?.length ? { hasSome: options.tags } : undefined,
      ...options.where
    }

    return prisma.workout.count({ where })
  },

  /**
   * Get the most recent workout for a user
   */
  async getMostRecent(userId: string) {
    return prisma.workout.findFirst({
      where: {
        userId,
        isDuplicate: false
      },
      orderBy: { date: 'desc' }
    })
  },

  /**
   * Find first workout matching criteria
   */
  async findFirst(
    userId: string,
    options: {
      date?: Date
      select?: Prisma.WorkoutSelect
    } = {}
  ) {
    return prisma.workout.findFirst({
      where: {
        userId,
        date: options.date
      },
      select: options.select
    })
  },

  /**
   * Find a workout by its external ID (source + externalId)
   * Useful for syncing integrations
   */
  async getByExternalId(userId: string, source: string, externalId: string) {
    return prisma.workout.findUnique({
      where: {
        userId_source_externalId: {
          userId,
          source,
          externalId
        }
      }
    })
  },

  /**
   * Get workouts that need AI analysis
   */
  async getPendingAnalysis(userId: string, endDate?: Date) {
    return prisma.workout.findMany({
      where: {
        userId,
        isDuplicate: false,
        date: endDate ? { lte: endDate } : undefined,
        OR: [
          { aiAnalysisStatus: null },
          { aiAnalysisStatus: 'NOT_STARTED' },
          { aiAnalysisStatus: 'PENDING' },
          // Its run may have died; the caller leaves out the ones that are still working
          { aiAnalysisStatus: 'PROCESSING' },
          { aiAnalysisStatus: 'FAILED' },
          // Only asked for by hand: an automatic run must not take these up again
          { aiAnalysisStatus: 'QUOTA_EXCEEDED' },
          { aiAnalysisStatus: 'OUTDATED' }
        ]
      },
      select: {
        id: true,
        title: true,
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
   * Create a new workout. `completePlanned` also marks its planned workout as done, so that
   * neither is saved without the other. Nothing is saved when `checkPlan`, by default the check for
   * the same day, throws for the plan as it is stored at that moment.
   */
  async create(
    data: Prisma.WorkoutUncheckedCreateInput,
    {
      completePlanned = false,
      checkPlan
    }: { completePlanned?: boolean; checkPlan?: (plan: { date: Date }) => void } = {}
  ) {
    const plannedWorkoutId = completePlanned ? data.plannedWorkoutId : null
    const created = plannedWorkoutId
      ? await prisma.$transaction(async (tx) => {
          const workout = await tx.workout.create({ data })
          const plan = await tx.plannedWorkout.update({
            where: { id: plannedWorkoutId, userId: data.userId },
            data: { completed: true, completionStatus: 'COMPLETED' },
            select: { date: true, type: true, category: true, user: { select: { timezone: true } } }
          })
          assertSessionAction(plan)
          if (checkPlan) checkPlan(plan)
          else assertSameDayAsPlan(workout, plan, plan.user.timezone || 'UTC')
          return workout
        })
      : await prisma.workout.create({ data })

    try {
      await queueWorkoutInsightEmail({
        workoutId: created.id,
        triggerType: 'on-workout-received'
      })
    } catch (error) {
      console.error('[WorkoutRepository] Failed to queue workout-received email', {
        workoutId: created.id,
        error
      })
    }

    await publishActivityEvent(created.userId, {
      scope: 'calendar',
      entityType: 'workout',
      entityId: created.id,
      reason: 'created'
    })

    return created
  },

  /**
   * Update a workout by ID
   */
  async update(
    id: string,
    data: Prisma.WorkoutUpdateInput,
    /** Throws P2025, without saving anything, when the workout does not match it. */
    condition?: Omit<Prisma.WorkoutWhereUniqueInput, 'id'>,
    /** Runs in the same transaction as the update. */
    afterUpdate?: (updated: Workout, tx: Prisma.TransactionClient) => Promise<void>
  ) {
    const args = { where: { ...condition, id }, data }
    const updated = afterUpdate
      ? await prisma.$transaction(async (tx) => {
          const owner = await tx.workout.findUnique({ where: { id }, select: { userId: true } })
          if (owner) await lockUser(tx, owner.userId)
          const saved = await tx.workout.update(args)
          await afterUpdate(saved, tx)
          return saved
        }, USER_LOCK_TRANSACTION)
      : await prisma.workout.update(args)

    await publishActivityEvent(updated.userId, {
      scope: 'calendar',
      entityType: 'workout',
      entityId: updated.id,
      reason: 'updated'
    })

    return updated
  },

  /**
   * Update a workout with values of an import. `build` gets the workout as it is stored. A
   * correction of the athlete is saved before that or has to wait, so that the import cannot
   * overwrite it. What the update outdates is marked.
   */
  async updateFromImport(
    id: string,
    build: (stored: Workout) => Prisma.WorkoutUpdateInput
  ): Promise<Workout> {
    let releasedPlanId: string | null = null
    let changedLoadDate: Date | undefined
    const updated = await prisma.$transaction(async (tx) => {
      const owner = await tx.workout.findUniqueOrThrow({ where: { id }, select: { userId: true } })
      await lockUser(tx, owner.userId)
      await tx.$queryRaw`SELECT "id" FROM "Workout" WHERE "id" = ${id} FOR NO KEY UPDATE`
      const stored = await tx.workout.findUniqueOrThrow({ where: { id } })
      const data = keepManualEdits(withoutImpossibleValues(build(stored), stored), stored)
      const updated = await tx.workout.update({ where: { id }, data })
      await discardAdherenceIfRemeasured(stored, updated, tx)
      await this.markAnalysisOutdatedIfRemeasured(stored, updated, tx)
      releasedPlanId = await this.releasePlanOfMovedImport(stored, updated, tx)
      changedLoadDate = await refreshCopiedLoad(tx, stored, updated)
      return updated
    }, USER_LOCK_TRANSACTION)
    if (changedLoadDate) await scheduleStressRecalculation(updated.userId, changedLoadDate)
    if (releasedPlanId) await this.announceReleasedPlan(updated, releasedPlanId)

    await publishActivityEvent(updated.userId, {
      scope: 'calendar',
      entityType: 'workout',
      entityId: id,
      reason: 'updated'
    })
    return updated
  },

  /**
   * Update a workout status (e.g. for analysis)
   */
  async updateStatus(id: string, status: string) {
    const updated = await prisma.workout.update({
      where: { id },
      data: { aiAnalysisStatus: status }
    })

    await publishActivityEvent(updated.userId, {
      scope: 'calendar',
      entityType: 'workout',
      entityId: updated.id,
      reason: 'updated'
    })

    return updated
  },

  /**
   * Update the analysis of a workout whose analysis status is still one of `statuses`.
   * Returns whether it was updated.
   */
  async updateAnalysis(
    id: string,
    statuses: string[],
    data: Prisma.WorkoutUpdateManyMutationInput,
    where?: Prisma.WorkoutWhereInput,
    /** The caller announces the change after its transaction. */
    tx?: Prisma.TransactionClient
  ): Promise<boolean> {
    const [updated] = await (tx ?? prisma).workout.updateManyAndReturn({
      where: { ...where, id, aiAnalysisStatus: { in: statuses } },
      data,
      select: { userId: true }
    })
    if (!updated) return false
    if (tx) return true

    await publishActivityEvent(updated.userId, {
      scope: 'calendar',
      entityType: 'workout',
      entityId: id,
      reason: 'updated'
    })
    return true
  },

  /**
   * The workout changed in a way its analysis describes. The text stays readable, its scores no
   * longer count (see `isAnalysisOutdated`), and a run still working from the old version stores
   * its result as OUTDATED. Returns whether the status is OUTDATED now: an attempt that waits or failed
   * keeps its own. Without PROCESSING in `statuses`, a run that notices the change by itself when it
   * saves stays visible as running, so that nobody starts a second one beside it.
   */
  async markAnalysisOutdated(
    id: string,
    statuses: string[] = ['COMPLETED', 'PROCESSING'],
    tx?: Prisma.TransactionClient
  ): Promise<boolean> {
    const isOutdated = await this.updateAnalysis(
      id,
      statuses,
      { aiAnalysisStatus: 'OUTDATED', ...WITHOUT_ANALYSIS_SCORES },
      undefined,
      tx
    )
    if (!isOutdated) {
      await (tx ?? prisma).workout.updateMany({
        where: { id, aiAnalysis: { not: null }, NOT: { aiAnalysisStatus: 'COMPLETED' } },
        data: WITHOUT_ANALYSIS_SCORES
      })
    }
    return isOutdated
  },

  /**
   * After an import: marks the analysis when the provider corrected what it describes. In the
   * transaction that saves the workout, as a repeated import would no longer see the change. A run
   * that is still working is left alone: without a result yet, marking it would make the next sync
   * pay for a second automatic analysis. It compares the measurements itself when it saves.
   */
  async markAnalysisOutdatedIfRemeasured(
    before: Parameters<typeof isAnalyzedDifferently>[0] | null | undefined,
    after: Parameters<typeof isAnalyzedDifferently>[1] & Pick<Workout, 'id'>,
    tx: Prisma.TransactionClient
  ): Promise<boolean> {
    if (!before || !isAnalyzedDifferently(before, after)) return false
    return this.markAnalysisOutdated(after.id, ['COMPLETED'], tx)
  },

  /**
   * After an import: a recording whose day the provider corrected no longer completes the plan of
   * the old day. Unlike one that the athlete unlinks, it can be matched with a plan of the new day.
   * In the transaction that saves the workout, after `lockUser`. Changes `after` along and returns
   * the plan, for `announceReleasedPlan` after the commit.
   */
  async releasePlanOfMovedImport(
    before: Workout | null | undefined,
    after: Workout,
    tx: Prisma.TransactionClient
  ): Promise<string | null> {
    if (!before?.date || !after.plannedWorkoutId || after.isDuplicate) return null
    if (before.date.getTime() === after.date.getTime()) return null

    const { id, userId } = after
    const user = await tx.user.findUnique({ where: { id: userId }, select: { timezone: true } })
    const timezone = user?.timezone || 'UTC'
    const planId = await unlinkMovedWorkout(tx, userId, id, before.date, timezone, before.rawJson)
    if (!planId) return null

    await tx.workout.update({ where: { id }, data: { autoLinkDisabledAt: null } })
    await allowAutoLinkForCopies(tx, userId, after)
    Object.assign(after, { plannedWorkoutId: null, autoLinkDisabledAt: null })
    if (await this.markAnalysisOutdated(id, ['COMPLETED'], tx)) after.aiAnalysisStatus = 'OUTDATED'
    return planId
  },

  async announceReleasedPlan({ id, userId }: Pick<Workout, 'id' | 'userId'>, planId: string) {
    try {
      await publishLinkEvents(userId, id, planId)
    } catch (error) {
      console.error('[WorkoutRepository] Failed to announce a released plan', {
        workoutId: id,
        error
      })
    }
  },

  /** Tells open pages about a change that was saved in a transaction, which announces nothing. */
  async announceUpdate({ id, userId }: Pick<Workout, 'id' | 'userId'>) {
    try {
      await publishActivityEvent(userId, {
        scope: 'calendar',
        entityType: 'workout',
        entityId: id,
        reason: 'updated'
      })
    } catch (error) {
      console.error('[WorkoutRepository] Failed to announce an updated workout', {
        workoutId: id,
        error
      })
    }
  },

  /**
   * Upsert a workout (create if new, update if exists)
   * Uses unique constraint on [userId, source, externalId]
   * Returns the record and a boolean indicating if it was created (isNew)
   * `updateData` can be built from the workout as it is stored under the locks.
   */
  async upsert(
    userId: string,
    source: string,
    externalId: string,
    createData: Prisma.WorkoutUncheckedCreateInput,
    updateData:
      Prisma.WorkoutUncheckedUpdateInput | ((stored: Workout) => Prisma.WorkoutUncheckedUpdateInput)
  ) {
    let changedLoadDate: Date | undefined
    const { existing, record, releasedPlanId } = await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      // Read under the locks: a correction can have been saved since the import started
      const existing = await lockImportedWorkout(tx, userId, source, externalId)
      const update =
        typeof updateData !== 'function'
          ? updateData
          : existing
            ? updateData(existing)
            : (createData as Prisma.WorkoutUncheckedUpdateInput)
      const changes = keepManualEdits(withoutImpossibleValues(update, existing), existing)
      // Normalization keeps an old estimate across profile changes. A corrected recording needs a new
      // one. A provider without a heart rate leaves the one that a merge copied here out of account.
      const resetEstimate =
        existing &&
        changes.tss === undefined &&
        isEstimatedTSS(existing) &&
        !hasEditedTss(existing) &&
        ((changes.durationSec !== undefined && changes.durationSec !== existing.durationSec) ||
          (changes.averageHr != null && changes.averageHr !== existing.averageHr))
      const record = await tx.workout.upsert({
        where: {
          userId_source_externalId: {
            userId,
            source,
            externalId
          }
        },
        create: withoutImpossibleValues(createData),
        update: resetEstimate ? { ...changes, tss: null, tssEstimate: null } : changes
      })
      await discardAdherenceIfRemeasured(existing, record, tx)
      await this.markAnalysisOutdatedIfRemeasured(existing, record, tx)
      const releasedPlanId = await this.releasePlanOfMovedImport(existing, record, tx)
      changedLoadDate = await refreshCopiedLoad(tx, existing, record)
      return { existing, record, releasedPlanId }
    }, USER_LOCK_TRANSACTION)
    if (changedLoadDate) await scheduleStressRecalculation(userId, changedLoadDate)
    if (releasedPlanId) await this.announceReleasedPlan(record, releasedPlanId)

    if (existing && !existing.isDuplicate && existing.date && record.date) {
      try {
        await recalculateStressAfterMove(userId, existing.date, record.date)
      } catch (error) {
        console.error('[WorkoutRepository] Failed to recalculate loads after a moved workout', {
          workoutId: record.id,
          error
        })
      }
    }

    if (!existing) {
      try {
        await queueWorkoutInsightEmail({
          workoutId: record.id,
          triggerType: 'on-workout-received'
        })
      } catch (error) {
        console.error('[WorkoutRepository] Failed to queue workout-received email', {
          workoutId: record.id,
          error
        })
      }
    }

    await publishActivityEvent(record.userId, {
      scope: 'calendar',
      entityType: 'workout',
      entityId: record.id,
      reason: existing ? 'updated' : 'created'
    })

    return {
      record,
      isNew: !existing
    }
  },

  /**
   * Update many workouts based on criteria
   */
  async updateMany(where: Prisma.WorkoutWhereInput, data: Prisma.WorkoutUpdateManyMutationInput) {
    return prisma.workout.updateMany({
      where,
      data
    })
  },

  /**
   * Delete a workout by ID. A copy that was hidden behind it takes its place; the caller
   * recalculates the training load from `recalculateFrom`.
   */
  async delete(id: string, userId: string) {
    let promotedId: string | undefined
    let promotedDate: Date | undefined
    const { deleted, pbTypes, recalculateFrom, clearedMarker } = await prisma.$transaction(
      async (tx) => {
        const workout = await tx.workout.findFirst({ where: { id, userId } })
        const recalculateFrom =
          workout &&
          (await promoteBestDuplicate(tx, workout, (promoted, shownOn) => {
            promotedId = promoted
            promotedDate = shownOn
          }))
        // The record of an uploaded file would otherwise outlive it and block a new upload.
        await tx.fitFile.deleteMany({ where: { workoutId: id, userId } })
        const pbTypes = await pbDetectionService.removeForWorkout(userId, id, tx)
        const deleted = await tx.workout.delete({
          where: { id, userId }
        })
        await resetPlanWithoutActivities(tx, deleted.plannedWorkoutId)
        const clearedMarker =
          pbTypes.length > 0 || promotedId
            ? await pbDetectionService.clearBackfillMarker(userId, tx)
            : undefined
        return { deleted, pbTypes, recalculateFrom, clearedMarker }
      },
      USER_LOCK_TRANSACTION
    )
    await pbDetectionService.rebuildAfterDeletion(userId, pbTypes, promotedId, clearedMarker)

    await publishActivityEvent(userId, {
      scope: 'calendar',
      entityType: 'workout',
      entityId: deleted.id,
      reason: 'deleted'
    })

    return { ...deleted, recalculateFrom, promotedDate }
  }
}
