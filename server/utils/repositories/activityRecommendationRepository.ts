import { prisma } from '../db'
import type { Prisma } from '@prisma/client'

/** The card shows this text. */
export const RECOMMENDATION_FAILED_REASONING =
  'We could not generate your recommendation. Please try again.'

export const activityRecommendationRepository = {
  async findToday(userId: string, date: Date) {
    return prisma.activityRecommendation.findFirst({
      where: {
        userId,
        date
      },
      include: {
        plannedWorkout: true
      },
      orderBy: { createdAt: 'desc' }
    })
  },

  /** Today's latest finished advice, also while a newer one is being worked out or has failed. */
  async findCompletedToday(userId: string, date: Date) {
    return prisma.activityRecommendation.findFirst({
      where: { userId, date, status: 'COMPLETED' },
      select: { id: true }
    })
  },

  /** Dismisses advice that waits for a decision. An accepted one has changed the plan. */
  async dismissPending(id: string, userId: string) {
    const { count } = await prisma.activityRecommendation.updateMany({
      where: {
        id,
        userId,
        status: 'COMPLETED',
        OR: [{ userAccepted: null }, { userAccepted: false }]
      },
      data: { status: 'DISMISSED', userAccepted: false }
    })
    return count > 0
  },

  async findById(id: string, userId: string) {
    return prisma.activityRecommendation.findUnique({
      where: { id, userId },
      include: {
        plannedWorkout: true
      }
    })
  },

  async create(data: Prisma.ActivityRecommendationCreateInput) {
    return prisma.activityRecommendation.create({
      data
    })
  },

  async createProcessingPlaceholder(userId: string, date: Date, id?: string) {
    return prisma.activityRecommendation.create({
      data: {
        id,
        user: { connect: { id: userId } },
        date,
        // No advice yet: it is replaced when the analysis succeeds.
        recommendation: 'pending',
        confidence: 0,
        reasoning: 'Analysis in progress...',
        status: 'PROCESSING'
      }
    })
  },

  async update(id: string, userId: string, data: Prisma.ActivityRecommendationUpdateInput) {
    return prisma.activityRecommendation.update({
      where: { id, userId },
      data
    })
  },

  /** Ends a recommendation whose run is gone. One that is finished stays as it is. */
  async failUnfinished(id: string, userId: string) {
    return prisma.activityRecommendation.updateMany({
      where: { id, userId, status: 'PROCESSING' },
      data: { status: 'FAILED', reasoning: RECOMMENDATION_FAILED_REASONING }
    })
  },

  async upsert(
    userId: string,
    date: Date,
    data: Omit<Prisma.ActivityRecommendationCreateInput, 'user' | 'date'>
  ) {
    // Note: ActivityRecommendation doesn't have a unique constraint on [userId, date] in the schema?
    // Let's check schema.prisma
    // @@index([userId, date]) is there, but not @@unique([userId, date])
    // So we use findFirst + update or create.
    const existing = await this.findToday(userId, date)
    if (existing) {
      return this.update(existing.id, userId, data)
    }
    return this.create({
      ...data,
      user: { connect: { id: userId } },
      date
    })
  }
}
