import { prisma } from '../db'
import type { Prisma } from '@prisma/client'

/** The statuses of recommendations the athlete is done with. */
const CLOSED_STATUSES = ['COMPLETED', 'DISMISSED']

type ListFilters = {
  status?: string
  isPinned?: boolean
  metric?: string
  category?: string
  sourceType?: string
  priority?: string
}

function listWhere(userId: string, filters: ListFilters) {
  const where: Prisma.RecommendationWhereInput = { userId }

  if (filters.status === 'CLOSED') {
    where.status = { in: CLOSED_STATUSES }
  } else if (filters.status && filters.status !== 'ALL') {
    where.status = filters.status
  }

  if (filters.isPinned !== undefined) {
    where.isPinned = filters.isPinned
  }

  if (filters.metric) where.metric = filters.metric
  if (filters.category) where.category = filters.category
  if (filters.sourceType) where.sourceType = filters.sourceType
  if (filters.priority) where.priority = { equals: filters.priority, mode: 'insensitive' }
  return where
}

export const recommendationRepository = {
  async list(
    userId: string,
    filters: ListFilters & {
      limit?: number
      skip?: number
      select?: Prisma.RecommendationSelect
    }
  ) {
    return prisma.recommendation.findMany({
      where: listWhere(userId, filters),
      // The recommendations of one generation can have the same time.
      orderBy: [{ generatedAt: 'desc' }, { id: 'desc' }],
      take: filters.limit || 50,
      ...(filters.skip ? { skip: filters.skip } : {}),
      ...(filters.select ? { select: filters.select } : {})
    })
  },

  async count(userId: string, filters: ListFilters) {
    return prisma.recommendation.count({ where: listWhere(userId, filters) })
  },

  async findById(id: string, userId: string) {
    return prisma.recommendation.findUnique({
      where: { id, userId }
    })
  },

  async getActive(userId: string) {
    return prisma.recommendation.findMany({
      where: { userId, status: 'ACTIVE' },
      orderBy: { generatedAt: 'desc' }
    })
  },

  /** The newest recommendations the athlete is done with. */
  async getClosed(userId: string, limit = 100) {
    return prisma.recommendation.findMany({
      where: { userId, status: { in: CLOSED_STATUSES } },
      orderBy: { generatedAt: 'desc' },
      take: limit,
      select: { title: true, status: true, generatedAt: true }
    })
  },

  async getCategories(userId: string) {
    const recs = await prisma.recommendation.findMany({
      where: { userId },
      select: { category: true }
    })
    return Array.from(new Set(recs.map((r) => r.category).filter(Boolean))) as string[]
  },

  /** Changes a recommendation unless it was rewritten since `generatedAt`. Returns whether it did. */
  async updateVersion(
    id: string,
    userId: string,
    generatedAt: Date,
    data: Prisma.RecommendationUpdateManyMutationInput
  ) {
    const { count } = await prisma.recommendation.updateMany({
      where: { id, userId, generatedAt },
      data
    })
    return count > 0
  },

  async saveGuide(id: string, userId: string, generatedAt: Date, guide: Prisma.InputJsonValue) {
    return this.updateVersion(id, userId, generatedAt, { implementationGuide: guide })
  },

  async update(id: string, userId: string, data: Prisma.RecommendationUpdateInput) {
    return prisma.recommendation.update({
      where: { id, userId },
      data
    })
  },

  generationWriter(
    snapshot: { id: string; generatedAt: Date }[],
    client: Prisma.TransactionClient = prisma
  ) {
    const changes = (
      userId: string,
      ids: string[],
      data: Prisma.RecommendationUpdateManyMutationInput
    ) =>
      client.recommendation.updateMany({
        where: {
          userId,
          status: 'ACTIVE',
          ...(data.status === 'DISMISSED' ? { isPinned: false } : {}),
          OR: snapshot
            .filter((row) => ids.includes(row.id))
            .map(({ id, generatedAt }) => ({ id, generatedAt }))
        },
        data
      })
    return {
      updateMany: changes,
      update: (id: string, userId: string, data: Prisma.RecommendationUpdateManyMutationInput) =>
        changes(userId, [id], data),
      createMany: (data: Prisma.RecommendationCreateManyInput[]) =>
        client.recommendation.createMany({ data })
    }
  },

  async clearAll(userId: string) {
    return prisma.recommendation.deleteMany({
      where: { userId }
    })
  }
}
