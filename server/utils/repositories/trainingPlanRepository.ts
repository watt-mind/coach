import { prisma } from '../db'
import type { Prisma } from '@prisma/client'

export const trainingPlanRepository = {
  async getById<T extends Prisma.TrainingPlanInclude>(
    id: string,
    userId: string,
    options: {
      include?: T
      select?: Prisma.TrainingPlanSelect
    } = {}
  ) {
    if (options.select) {
      return prisma.trainingPlan.findFirst({
        where: { id, userId },
        select: options.select
      })
    }
    // We cast the return to allow T to drive the result type, leveraging Prisma's automatic inference
    return prisma.trainingPlan.findFirst({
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

  async update(id: string, userId: string, data: Prisma.TrainingPlanUpdateInput) {
    return prisma.trainingPlan.update({
      where: { id, userId },
      data
    })
  },

  /** Returns false when the plan is no longer a draft, e.g. for the second of two requests. */
  async activateDraft(id: string, userId: string, data: { startDate?: Date } = {}) {
    const { count } = await prisma.trainingPlan.updateMany({
      where: { id, userId, status: 'DRAFT' },
      data: { ...data, status: 'ACTIVE' }
    })
    return count > 0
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
  },

  async cleanupWorkouts(
    userId: string,
    planId: string,
    minDate: Date,
    client: Prisma.TransactionClient = prisma
  ) {
    const planScope = {
      userId,
      date: { gte: minDate },
      trainingWeek: {
        block: {
          trainingPlanId: planId
        }
      },
      completed: false
    }

    // A. Unlink User-Managed Workouts (preserve them)
    await client.plannedWorkout.updateMany({
      where: {
        ...planScope,
        managedBy: 'USER'
      },
      data: {
        trainingWeekId: null
      }
    })

    // B. Delete AI-Managed Workouts
    return client.plannedWorkout.deleteMany({
      where: {
        ...planScope,
        managedBy: { not: 'USER' }
      }
    })
  }
}
