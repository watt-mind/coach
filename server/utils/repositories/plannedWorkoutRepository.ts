import { createError } from 'h3'
import type { PlannedWorkout, Prisma } from '@prisma/client'

import { publishActivityEvent } from '../activity-realtime'
import { prisma } from '../db'
import { NOT_TEMPLATE_WHERE } from '../planned-sessions'
import { lockUser, USER_LOCK_TRANSACTION } from '../user-lock'
import { withAnalysesLosingPlans } from '../workout-analysis-result'
import { workoutRepository } from './workoutRepository'

/** What a check together with an update sees of the workout as it is then. */
const CURRENT_SESSION_SELECT = {
  title: true,
  type: true,
  category: true,
  structuredWorkout: true,
  date: true,
  startTime: true,
  durationSec: true,
  tss: true,
  completed: true,
  completionStatus: true,
  completedWorkouts: { where: { isDuplicate: false }, select: { id: true }, take: 1 },
  lastGenerationContext: true,
  structureRevision: true,
  structureHash: true,
  lastStructureEditSource: true
} as const
export type CurrentSession = Prisma.PlannedWorkoutGetPayload<{
  select: typeof CURRENT_SESSION_SELECT
}>

/** Reads a workout that nothing else can change until the transaction ends. Needs the user lock. */
async function lockCurrentSession(tx: Prisma.TransactionClient, id: string, userId: string) {
  // Runs before the workout, the lock order of the structure generation: otherwise a deadlock.
  await tx.$queryRaw`
    SELECT "id" FROM "WorkoutStructureGenerationRun"
    WHERE "plannedWorkoutId" = ${id} AND "status" IN ('PENDING', 'RUNNING')
    ORDER BY "id" FOR UPDATE`
  await tx.$queryRaw`SELECT "id" FROM "PlannedWorkout" WHERE "id" = ${id} FOR UPDATE`
  return tx.plannedWorkout.findFirst({ where: { id, userId }, select: CURRENT_SESSION_SELECT })
}

export const plannedWorkoutRepository = {
  /**
   * Throw 400 when a client-sent ID is another user's planned workout. IDs that no longer exist
   * are fine: a sync may delete a workout while the athlete is choosing.
   */
  async assertOwned(userId: string, ids: unknown) {
    if (ids === undefined || ids === null) return
    const isList = Array.isArray(ids) && ids.every((id) => typeof id === 'string')
    const unique = isList ? [...new Set(ids as string[])] : []
    if (
      !isList ||
      (unique.length > 0 &&
        (await prisma.plannedWorkout.count({
          where: { id: { in: unique }, userId: { not: userId } }
        })) > 0)
    ) {
      throw createError({ statusCode: 400, message: 'Invalid anchor workouts.' })
    }
  },

  /**
   * Throw 404 unless the training week is part of one of the user's plans. Another user's week
   * reads the same as a missing one.
   */
  async assertTrainingWeekOwned(
    userId: string,
    trainingWeekId: unknown,
    client: Prisma.TransactionClient = prisma
  ) {
    const week =
      typeof trainingWeekId === 'string'
        ? await client.trainingWeek.findFirst({
            where: { id: trainingWeekId, block: { plan: { userId } } },
            select: { id: true, startDate: true, endDate: true }
          })
        : null
    if (!week) throw createError({ statusCode: 404, message: 'Training week not found' })
    return week
  },

  /**
   * Get a single planned workout by ID, ensuring it belongs to the user
   */
  async getById(
    id: string,
    userId: string,
    options: {
      include?: Prisma.PlannedWorkoutInclude
      select?: Prisma.PlannedWorkoutSelect
    } = {}
  ) {
    if (options.select) {
      return prisma.plannedWorkout.findFirst({
        where: { id, userId },
        select: options.select
      })
    }
    return prisma.plannedWorkout.findFirst({
      where: { id, userId },
      include: options.include
    })
  },

  /**
   * Create a new planned workout. `resolve` returns the fields that depend on what else is on the
   * calendar; no other change of it comes in between.
   */
  async create(
    data: Prisma.PlannedWorkoutUncheckedCreateInput,
    resolve?: (
      tx: Prisma.TransactionClient
    ) => Promise<Partial<Prisma.PlannedWorkoutUncheckedCreateInput>>
  ) {
    const created = resolve
      ? await prisma.$transaction(async (tx) => {
          await lockUser(tx, data.userId)
          return tx.plannedWorkout.create({ data: { ...data, ...(await resolve(tx)) } })
        }, USER_LOCK_TRANSACTION)
      : await prisma.plannedWorkout.create({ data })

    await publishActivityEvent(created.userId, {
      scope: 'calendar',
      entityType: 'planned_workout',
      entityId: created.id,
      reason: 'created'
    })

    return created
  },

  /**
   * Update a planned workout
   * Enforces userId check if provided. With `beforeUpdate`, nothing is saved when it throws for
   * the schedule as it is stored at that moment; what it writes with `tx` is saved together. So is
   * what `afterUpdate` writes, which gets the workout as this update leaves it.
   */
  async update(
    id: string,
    userId: string,
    data: Prisma.PlannedWorkoutUpdateInput,
    beforeUpdate?: (current: CurrentSession, tx: Prisma.TransactionClient) => void | Promise<void>,
    /** Throws P2025, without saving anything, when the workout does not match it. */
    expected?: { description: string | null; syncStatus?: string | null },
    afterUpdate?: (saved: PlannedWorkout, tx: Prisma.TransactionClient) => Promise<void>
  ) {
    const args = { where: { id, userId, ...expected }, data }
    const updated =
      beforeUpdate || afterUpdate
        ? await prisma.$transaction(async (tx) => {
            await lockUser(tx, userId)
            const current = await lockCurrentSession(tx, id, userId)
            if (current) await beforeUpdate?.(current, tx)
            const saved = await tx.plannedWorkout.update(args)
            await afterUpdate?.(saved, tx)
            return saved
          }, USER_LOCK_TRANSACTION)
        : await prisma.plannedWorkout.update(args)

    await publishActivityEvent(userId, {
      scope: 'calendar',
      entityType: 'planned_workout',
      entityId: updated.id,
      reason: 'updated'
    })

    return updated
  },

  /**
   * Delete a planned workout. A recording of it stays, and its analysis is marked as outdated.
   * With `beforeDelete`, nothing is deleted when it throws for the workout as it is stored then;
   * what it writes with `tx` is saved together with the delete.
   */
  async delete(
    id: string,
    userId: string,
    beforeDelete?: (current: CurrentSession, tx: Prisma.TransactionClient) => void | Promise<void>
  ) {
    const { result: deleted, outdatedIds } = await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      if (beforeDelete) {
        const current = await lockCurrentSession(tx, id, userId)
        if (current) await beforeDelete(current, tx)
      }
      return withAnalysesLosingPlans(tx, [id], () =>
        tx.plannedWorkout.delete({ where: { id, userId } })
      )
    }, USER_LOCK_TRANSACTION)
    for (const workoutId of outdatedIds) {
      await workoutRepository.announceUpdate({ id: workoutId, userId })
    }

    await publishActivityEvent(userId, {
      scope: 'calendar',
      entityType: 'planned_workout',
      entityId: deleted.id,
      reason: 'deleted'
    })

    return deleted
  },

  /**
   * List the planned workouts of the calendar, without those of saved plan templates
   */
  async list(
    userId: string,
    options: {
      startDate?: Date
      endDate?: Date
      limit?: number
      offset?: number
      independentOnly?: boolean
      orderBy?:
        | Prisma.PlannedWorkoutOrderByWithRelationInput
        | Prisma.PlannedWorkoutOrderByWithRelationInput[]
      include?: Prisma.PlannedWorkoutInclude
      select?: Prisma.PlannedWorkoutSelect
      where?: Prisma.PlannedWorkoutWhereInput
    } = {}
  ) {
    const where: Prisma.PlannedWorkoutWhereInput = {
      userId,
      date: {
        gte: options.startDate
      },
      ...options.where
    }

    if (options.endDate) {
      if (where.date && typeof where.date === 'object') {
        ;(where.date as any).lte = options.endDate
      } else {
        where.date = { lte: options.endDate }
      }
    }

    if (options.independentOnly) {
      where.trainingWeekId = null
    }

    return prisma.plannedWorkout.findMany({
      where: { ...where, AND: [NOT_TEMPLATE_WHERE, ...[where.AND ?? []].flat()] },
      orderBy:
        options.orderBy ||
        (options.offset === undefined
          ? [{ date: 'asc' }, { startTime: 'asc' }]
          : [{ date: 'asc' }, { startTime: 'asc' }, { id: 'asc' }]),
      ...(options.offset !== undefined ? { skip: options.offset } : {}),
      take: options.limit,
      // Prisma takes one of the two
      ...((options.select ? { select: options.select } : { include: options.include }) as {
        include?: Prisma.PlannedWorkoutInclude
      })
    })
  }
}
