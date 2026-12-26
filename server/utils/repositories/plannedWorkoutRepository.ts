import { prisma } from '../db'
import type { Prisma } from '@prisma/client'
import { publishActivityEvent } from '../activity-realtime'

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
  async assertTrainingWeekOwned(userId: string, trainingWeekId: unknown) {
    const week =
      typeof trainingWeekId === 'string'
        ? await prisma.trainingWeek.findFirst({
            where: { id: trainingWeekId, block: { plan: { userId } } },
            select: { id: true }
          })
        : null
    if (!week) throw createError({ statusCode: 404, message: 'Training week not found' })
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
   * Create a new planned workout
   */
  async create(data: Prisma.PlannedWorkoutUncheckedCreateInput) {
    const created = await prisma.plannedWorkout.create({
      data
    })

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
   * Enforces userId check if provided. With `assertCurrent`, nothing is saved when it throws for
   * the schedule as it is stored at that moment.
   */
  async update(
    id: string,
    userId: string,
    data: Prisma.PlannedWorkoutUpdateInput,
    assertCurrent?: (current: { date: Date; startTime: string | null }) => void,
    expected?: { description: string | null; syncStatus?: string | null }
  ) {
    const args = { where: { id, userId, ...expected }, data }
    const updated = assertCurrent
      ? await prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "PlannedWorkout" WHERE "id" = ${id} FOR UPDATE`
          const current = await tx.plannedWorkout.findFirst({
            where: { id, userId },
            select: { date: true, startTime: true }
          })
          if (current) assertCurrent(current)
          return await tx.plannedWorkout.update(args)
        })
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
   * Delete a planned workout
   */
  async delete(id: string, userId: string) {
    const deleted = await prisma.plannedWorkout.delete({
      where: { id, userId }
    })

    await publishActivityEvent(userId, {
      scope: 'calendar',
      entityType: 'planned_workout',
      entityId: deleted.id,
      reason: 'deleted'
    })

    return deleted
  },

  /**
   * List planned workouts with filters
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
      where,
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
