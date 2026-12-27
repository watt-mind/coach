import { prisma } from '../db'
import { lockUser, USER_LOCK_TRANSACTION } from '../user-lock'
import type { Prisma } from '@prisma/client'

/** Moves the dates of a plan's blocks and weeks. Its workouts keep their dates. */
async function shiftBlocksAndWeeks(tx: Prisma.TransactionClient, planId: string, days: number) {
  if (days === 0) return
  await tx.$executeRaw`
    UPDATE "TrainingWeek" week
    SET "startDate" = week."startDate" + make_interval(days => ${days}::int),
        "endDate" = week."endDate" + make_interval(days => ${days}::int)
    FROM "TrainingBlock" block
    WHERE block."id" = week."blockId" AND block."trainingPlanId" = ${planId}`
  await tx.$executeRaw`
    UPDATE "TrainingBlock"
    SET "startDate" = "startDate" + make_interval(days => ${days}::int)
    WHERE "trainingPlanId" = ${planId}`
}

export const trainingPlanRepository = {
  async getById<T extends Prisma.TrainingPlanInclude>(
    id: string,
    userId: string,
    options: {
      include?: T
      select?: Prisma.TrainingPlanSelect
    } = {},
    tx: Prisma.TransactionClient = prisma
  ) {
    if (options.select) {
      return tx.trainingPlan.findFirst({
        where: { id, userId },
        select: options.select
      })
    }
    // We cast the return to allow T to drive the result type, leveraging Prisma's automatic inference
    return tx.trainingPlan.findFirst({
      where: { id, userId },
      include: options.include
    }) as unknown as Promise<Prisma.TrainingPlanGetPayload<{ include: T }> | null>
  },

  async getActive<T extends Prisma.TrainingPlanInclude>(
    userId: string,
    options: {
      include?: T
    } = {}
  ) {
    return prisma.trainingPlan.findFirst({
      where: { userId, status: 'ACTIVE', isTemplate: false },
      include: options.include,
      orderBy: { createdAt: 'desc' }
    }) as unknown as Promise<Prisma.TrainingPlanGetPayload<{ include: T }> | null>
  },

  async create<T extends Prisma.TrainingPlanInclude>(
    data: Prisma.TrainingPlanUncheckedCreateInput,
    include?: T,
    client: Prisma.TransactionClient = prisma
  ) {
    return client.trainingPlan.create({
      data,
      include
    }) as unknown as Promise<Prisma.TrainingPlanGetPayload<{ include: T }>>
  },

  async update(
    id: string,
    userId: string,
    data: Prisma.TrainingPlanUpdateInput,
    client: Prisma.TransactionClient = prisma
  ) {
    return client.trainingPlan.update({
      where: { id, userId },
      data
    })
  },

  /**
   * Returns null when the plan is no longer a draft, e.g. for the second of two requests, and
   * otherwise the time that `revertToDraft` needs. With `shiftDays` its blocks and weeks move by
   * that many days.
   */
  async activateDraft(
    id: string,
    userId: string,
    options: { startDate?: Date; customInstructions?: string; shiftDays?: number } = {}
  ) {
    const { shiftDays = 0, ...data } = options
    return prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      const activatedAt = new Date()
      const { count } = await tx.trainingPlan.updateMany({
        where: { id, userId, status: 'DRAFT' },
        data: { ...data, status: 'ACTIVE', updatedAt: activatedAt }
      })
      if (count === 0) return null
      await shiftBlocksAndWeeks(tx, id, shiftDays)
      return activatedAt
    }, USER_LOCK_TRANSACTION)
  },

  /**
   * Lets a repeated request continue an activation: from here on the request that began it can no
   * longer revert the plan. Returns false when it already has, or the plan has ended.
   */
  async resumeActivation(id: string, userId: string) {
    const { count } = await prisma.trainingPlan.updateMany({
      where: { id, userId, status: 'ACTIVE' },
      data: { updatedAt: new Date() }
    })
    return count > 0
  },

  /**
   * Undoes `activateDraft`, with the start date and the shift that it was called with and the time
   * that it returned. `customInstructions` are the ones from before, if it replaced them. Returns
   * false, and changes nothing, when the plan was changed since.
   */
  async revertToDraft(
    id: string,
    userId: string,
    startDate: Date | null,
    shiftDays: number,
    activatedAt: Date,
    customInstructions?: string | null
  ) {
    return prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      const { count } = await tx.trainingPlan.updateMany({
        where: { id, userId, status: 'ACTIVE', updatedAt: activatedAt },
        data: { status: 'DRAFT', startDate, customInstructions }
      })
      if (count > 0) await shiftBlocksAndWeeks(tx, id, -shiftDays)
      return count > 0
    }, USER_LOCK_TRANSACTION)
  },

  async delete(id: string, userId: string) {
    return prisma.trainingPlan.delete({
      where: { id, userId }
    })
  },

  async list<T extends Prisma.TrainingPlanInclude>(
    userId: string,
    options: {
      status?: string
      isTemplate?: boolean
      include?: T
    } = {},
    client: Prisma.TransactionClient = prisma
  ) {
    return client.trainingPlan.findMany({
      where: {
        userId,
        status: options.status,
        isTemplate: options.isTemplate
      },
      include: options.include,
      orderBy: { createdAt: 'desc' }
    }) as unknown as Promise<Array<Prisma.TrainingPlanGetPayload<{ include: T }>>>
  },

  async archiveAllExcept(
    userId: string,
    exceptId: string,
    client: Prisma.TransactionClient = prisma
  ) {
    return client.trainingPlan.updateMany({
      where: {
        userId,
        status: 'ACTIVE',
        isTemplate: false,
        id: { not: exceptId }
      },
      data: {
        status: 'ARCHIVED'
      }
    })
  }
}
