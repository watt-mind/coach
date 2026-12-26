import { prisma } from '../db'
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
   * Returns false when the plan is no longer a draft, e.g. for the second of two requests. With
   * `shiftDays` its blocks and weeks move by that many days.
   */
  async activateDraft(
    id: string,
    userId: string,
    options: { startDate?: Date; customInstructions?: string; shiftDays?: number } = {}
  ) {
    const { shiftDays = 0, ...data } = options
    return prisma.$transaction(async (tx) => {
      const { count } = await tx.trainingPlan.updateMany({
        where: { id, userId, status: 'DRAFT' },
        data: { ...data, status: 'ACTIVE' }
      })
      if (count > 0) await shiftBlocksAndWeeks(tx, id, shiftDays)
      return count > 0
    })
  },

  /** Undoes `activateDraft`, with the start date and the shift that it was called with. */
  async revertToDraft(id: string, userId: string, startDate: Date | null, shiftDays = 0) {
    await prisma.$transaction(async (tx) => {
      await tx.trainingPlan.update({
        where: { id, userId },
        data: { status: 'DRAFT', startDate }
      })
      await shiftBlocksAndWeeks(tx, id, -shiftDays)
    })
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
