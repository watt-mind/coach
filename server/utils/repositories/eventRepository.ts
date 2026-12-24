import type { Prisma } from '@prisma/client'
import { createError } from 'h3'
import { movedEventEnd } from '../../../shared/event-dates'
import { prisma } from '../db'

/**
 * Returns the unique goal IDs, or throws 403 when any of them is missing or
 * belongs to another user. Both cases give the same error so IDs cannot be probed.
 */
async function requireOwnedGoalIds(userId: string, goalIds: string[]) {
  const uniqueGoalIds = [...new Set(goalIds)]
  if (uniqueGoalIds.length === 0) return uniqueGoalIds

  const ownedGoals = await prisma.goal.findMany({
    where: { id: { in: uniqueGoalIds }, userId },
    select: { id: true }
  })

  if (ownedGoals.length !== uniqueGoalIds.length) {
    throw createError({
      statusCode: 403,
      message: 'Not authorized to link one or more goals'
    })
  }

  return uniqueGoalIds
}

export const eventRepository = {
  /**
   * Get all events for a user
   */
  async getForUser(userId: string, options: { includePublic?: boolean } = {}) {
    const events = await prisma.event.findMany({
      where: {
        OR: [{ userId }, options.includePublic ? { isPublic: true } : {}]
      },
      orderBy: {
        date: 'asc'
      },
      include: {
        goals: {
          select: {
            id: true,
            userId: true,
            title: true,
            status: true
          }
        }
      }
    })

    // Public events can belong to other users, so match goals to each event's owner.
    return events.map((event) => ({
      ...event,
      goals: event.goals
        .filter((goal) => goal.userId === event.userId)
        .map(({ userId: _goalUserId, ...goal }) => goal)
    }))
  },

  /**
   * Get a specific event by ID with ownership check
   */
  async getById(id: string, userId: string) {
    const event = await prisma.event.findUnique({
      where: { id },
      include: {
        goals: true
      }
    })

    if (!event) return null
    if (event.userId !== userId && !event.isPublic) return null

    return { ...event, goals: event.goals.filter((goal) => goal.userId === event.userId) }
  },

  /**
   * Create a new event
   */
  async create(userId: string, data: any) {
    const { goalIds, ...eventData } = data
    const ownedGoalIds = goalIds ? await requireOwnedGoalIds(userId, goalIds) : undefined

    return prisma.event.create({
      data: {
        ...eventData,
        userId,
        goals: ownedGoalIds
          ? {
              connect: ownedGoalIds.map((id: string) => ({ id }))
            }
          : undefined
      }
    })
  },

  /**
   * Update an existing event
   */
  async update(id: string, userId: string, data: any) {
    // Verify ownership
    const existing = await prisma.event.findUnique({
      where: { id },
      select: { userId: true, date: true, endDate: true }
    })

    if (!existing || existing.userId !== userId) {
      throw new Error('Not authorized to update this event')
    }

    const { goalIds, ...eventData } = data
    const ownedGoalIds = goalIds ? await requireOwnedGoalIds(userId, goalIds) : undefined

    return prisma.event.update({
      where: { id },
      data: {
        ...eventData,
        endDate:
          eventData.date && eventData.endDate === undefined && existing.endDate
            ? movedEventEnd(existing, eventData.date)
            : eventData.endDate,
        goals: ownedGoalIds
          ? {
              set: ownedGoalIds.map((id: string) => ({ id }))
            }
          : undefined
      }
    })
  },

  /**
   * Delete an event
   */
  async delete(id: string, userId: string) {
    // Verify ownership
    const existing = await prisma.event.findUnique({
      where: { id },
      select: { userId: true }
    })

    if (!existing || existing.userId !== userId) {
      throw new Error('Not authorized to delete this event')
    }

    return prisma.event.delete({
      where: { id }
    })
  },

  /** The last day that keeps a stored event's length when an import moves its first day. */
  async endAfterMove(
    where: Prisma.EventWhereUniqueInput,
    newDate: Date,
    tx: Prisma.TransactionClient = prisma
  ): Promise<Date | null | undefined> {
    const existing = await tx.event.findUnique({ where, select: { date: true, endDate: true } })
    return existing?.endDate ? movedEventEnd(existing, newDate) : undefined
  },

  /**
   * Upsert an external event (from Intervals/Strava)
   */
  async upsertExternal(userId: string, source: string, externalId: string, data: any) {
    const where = { userId_source_externalId: { userId, source, externalId } }
    // Races on Intervals.icu take one day, so a longer event keeps its length from here.
    return prisma.event.upsert({
      where,
      update: { ...data, endDate: await this.endAfterMove(where, data.date) },
      create: {
        ...data,
        userId,
        source,
        externalId
      }
    })
  }
}
