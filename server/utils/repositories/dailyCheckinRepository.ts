import { prisma } from '../db'
import type { DailyCheckin, Prisma } from '@prisma/client'

/** The questions with an id for each, or null when they have one already. */
function withOwnIds(questions: Prisma.JsonValue) {
  if (!Array.isArray(questions)) return null
  const taken = new Set(questions.map((question: any) => question?.id))
  if (taken.size === questions.length && !taken.has(undefined)) return null
  const seen = new Set<string>()
  return questions.map((question: any) => {
    let id = question?.id
    for (let i = 1; !id || seen.has(id); i++) if (!taken.has(`q${i}`)) id = `q${i}`
    seen.add(id)
    return { ...question, id }
  })
}

/**
 * The model used to choose the ids, also the same one twice. Answers are stored by id, so such a
 * check-in could not be answered. It gets other ids when it is read.
 */
async function repairIds<T extends DailyCheckin | null>(checkin: T): Promise<T> {
  const questions = checkin && withOwnIds(checkin.questions)
  if (!questions) return checkin
  const { count } = await prisma.dailyCheckin.updateMany({
    where: { id: checkin.id, questions: { equals: checkin.questions as Prisma.InputJsonValue } },
    data: { questions, updatedAt: checkin.updatedAt }
  })
  return count
    ? { ...checkin, questions }
    : ((await prisma.dailyCheckin.findUnique({ where: { id: checkin.id } })) as T)
}

export const dailyCheckinRepository = {
  async getByDate(userId: string, date: Date) {
    return repairIds(
      await prisma.dailyCheckin.findUnique({
        where: {
          userId_date: {
            userId,
            date
          }
        }
      })
    )
  },

  async findById(id: string) {
    return repairIds(
      await prisma.dailyCheckin.findUnique({
        where: { id }
      })
    )
  },

  /**
   * In any status: answers given before a regeneration stay until it has replaced the questions,
   * and the recommendation counts them as read.
   */
  async getHistory(userId: string, startDate: Date, endDate: Date) {
    return prisma.dailyCheckin.findMany({
      where: {
        userId,
        date: {
          gte: startDate,
          lte: endDate
        }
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
    const checkins = await prisma.dailyCheckin.findMany({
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
    return Promise.all(checkins.map(repairIds))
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
