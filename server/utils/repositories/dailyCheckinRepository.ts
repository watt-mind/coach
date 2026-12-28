import { prisma } from '../db'
import type { Prisma } from '@prisma/client'

export const dailyCheckinRepository = {
  async getByDate(userId: string, date: Date) {
    return prisma.dailyCheckin.findUnique({
      where: {
        userId_date: {
          userId,
          date
        }
      }
    })
  },

  async findById(id: string) {
    return prisma.dailyCheckin.findUnique({
      where: { id }
    })
  },

  async getHistory(userId: string, startDate: Date, endDate: Date) {
    return prisma.dailyCheckin.findMany({
      where: {
        userId,
        date: {
          gte: startDate,
          lte: endDate
        },
        status: 'COMPLETED'
      },
      orderBy: { date: 'desc' },
      select: {
        date: true,
        questions: true,
        userNotes: true
      }
    })
  },

  async getHistoryDetailed(userId: string, startDate: Date, endDate: Date) {
    return prisma.dailyCheckin.findMany({
      where: {
        userId,
        date: {
          gte: startDate,
          lte: endDate
        },
        status: 'COMPLETED'
      },
      orderBy: { date: 'desc' }
    })
  },

  async getRecent(userId: string, limit: number = 7) {
    return prisma.dailyCheckin.findMany({
      where: {
        userId,
        status: 'COMPLETED'
      },
      orderBy: { date: 'desc' },
      take: limit,
      select: {
        date: true,
        questions: true,
        userNotes: true
      }
    })
  },

  async create(data: Prisma.DailyCheckinCreateInput) {
    return prisma.dailyCheckin.create({
      data
    })
  },

  async update(
    id: string,
    data: Prisma.DailyCheckinUpdateInput,
    unchangedQuestions?: Prisma.JsonValue
  ) {
    return prisma.dailyCheckin.update({
      where: {
        id,
        ...(unchangedQuestions
          ? { questions: { equals: unchangedQuestions as Prisma.InputJsonValue } }
          : {})
      },
      data
    })
  },

  async claimRegeneration(id: string, expected: Date | Prisma.JsonValue) {
    const claimed = await prisma.dailyCheckin.updateManyAndReturn({
      where:
        expected instanceof Date
          ? { id, updatedAt: expected }
          : { id, questions: { equals: expected as Prisma.InputJsonValue } },
      data: { status: 'PROCESSING' },
      select: { questions: true, status: true }
    })
    return claimed.at(0) ?? null
  },

  /**
   * Update a check-in whose status is still one of `statuses`. Returns whether it was updated.
   *
   * Reading today's check-in turns a slow regeneration back to COMPLETED with its old questions.
   * Check the original questions in every state, including that recovery case.
   */
  async updateIfStatus(
    id: string,
    statuses: string[],
    data: Prisma.DailyCheckinUpdateManyMutationInput,
    unchangedQuestions?: Prisma.JsonValue
  ): Promise<boolean> {
    const { count } = await prisma.dailyCheckin.updateMany({
      where: {
        id,
        status: { in: unchangedQuestions ? [...statuses, 'COMPLETED'] : statuses },
        ...(unchangedQuestions
          ? { questions: { equals: unchangedQuestions as Prisma.InputJsonValue } }
          : {})
      },
      data
    })
    return count > 0
  },

  /** Close a generation that stopped reporting, unless it has been written since it was read. */
  async closeStuck(
    stuck: { id: string; status: string; updatedAt: Date },
    status: 'COMPLETED' | 'FAILED'
  ) {
    await prisma.dailyCheckin.updateMany({
      where: { id: stuck.id, status: stuck.status, updatedAt: stuck.updatedAt },
      data: { status }
    })
  },

  async delete(id: string) {
    return prisma.dailyCheckin.delete({
      where: { id }
    })
  },

  async syncFeedback(entityId: string, feedback: string | null, feedbackText: string | null) {
    return prisma.dailyCheckin.update({
      where: { id: entityId },
      data: { feedback, feedbackText }
    })
  }
}
