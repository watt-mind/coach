import type { Prisma } from '@prisma/client'
import { createError } from 'h3'
import { movedEventEnd } from '../../../shared/event-dates'
import { prisma } from '../db'

/**
 * Returns the unique goal IDs, or throws 403 when any of them is missing or
 * belongs to another user. Both cases give the same error so IDs cannot be probed.
 */
async function requireOwnedGoalIds(
  userId: string,
  goalIds: string[],
  tx: Prisma.TransactionClient
) {
  const uniqueGoalIds = [...new Set(goalIds)]
  if (uniqueGoalIds.length === 0) return uniqueGoalIds

  const ownedGoals = await tx.goal.findMany({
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

/** An event with an edit that Intervals.icu does not have yet. An import must leave it alone. */
export function isUnpublishedEvent(event: { syncStatus?: string | null; source?: string | null }) {
  return (
    event.syncStatus === 'PENDING' ||
    event.syncStatus === 'FAILED' ||
    // Imported races edited without a connection used to be stored like this.
    (event.syncStatus === 'LOCAL_ONLY' && event.source === 'intervals')
  )
}

function isSameValue(stored: unknown, incoming: unknown) {
  return stored instanceof Date && incoming instanceof Date
    ? stored.getTime() === incoming.getTime()
    : stored === incoming
}

export const eventRepository = {
  /**
   * Get all events for a user
   */
  async getForUser(userId: string, options: { includePublic?: boolean } = {}) {
    const events = await prisma.event.findMany({
      where: options.includePublic ? { OR: [{ userId }, { isPublic: true }] } : { userId },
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
  async create(userId: string, data: any, tx: Prisma.TransactionClient = prisma) {
    const { goalIds, ...eventData } = data
    const ownedGoalIds = goalIds ? await requireOwnedGoalIds(userId, goalIds, tx) : undefined

    return tx.event.create({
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
   * Update an existing event. With `seenAt`, the `updatedAt` that the athlete's form was filled
   * from, an event that was changed since is refused.
   */
  async update(
    id: string,
    userId: string,
    data: any,
    { tx = prisma, seenAt }: { tx?: Prisma.TransactionClient; seenAt?: Date } = {}
  ) {
    // Verify ownership
    const existing = await tx.event.findUnique({
      where: { id },
      select: { userId: true, date: true, endDate: true }
    })

    if (!existing || existing.userId !== userId) {
      throw new Error('Not authorized to update this event')
    }

    const { goalIds, ...eventData } = data
    const ownedGoalIds = goalIds ? await requireOwnedGoalIds(userId, goalIds, tx) : undefined

    const update = tx.event.update({
      where: { id, ...(seenAt && { updatedAt: seenAt }) },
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
    if (!seenAt) return update

    return update.catch((error: any) => {
      if (error?.code !== 'P2025') throw error
      throw createError({
        statusCode: 409,
        message:
          'This event was changed in the meantime. Reload the page and make your change again.'
      })
    })
  },

  /**
   * Gives events a new version when their goals change, so that a form with the old goals is
   * refused. Call it before the goal is written: saving an event locks the two in this order.
   */
  async markGoalsChanged(ids: string[], userId: string, tx: Prisma.TransactionClient = prisma) {
    if (ids.length === 0) return
    await tx.event.updateMany({
      where: { id: { in: ids }, userId },
      data: { updatedAt: new Date() }
    })
  },

  /**
   * Delete an event
   */
  async delete(id: string, userId: string, tx: Prisma.TransactionClient = prisma) {
    // Verify ownership
    const existing = await tx.event.findUnique({
      where: { id },
      select: { userId: true }
    })

    if (!existing || existing.userId !== userId) {
      throw new Error('Not authorized to delete this event')
    }

    return tx.event.delete({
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
   * Upsert an external event (from Intervals/Strava). An unpublished edit of the athlete stays, and
   * an import without news leaves the event untouched, so that `updatedAt` only tells of changes.
   * With `seen`, the version from before the import's data was read, nothing is written to an event
   * that was saved, created or deleted here since.
   */
  async upsertExternal(
    userId: string,
    source: string,
    externalId: string,
    data: any,
    tx: Prisma.TransactionClient = prisma,
    seen?: { updatedAt: number | undefined }
  ) {
    const where = { userId_source_externalId: { userId, source, externalId } }
    const existing = await tx.event.findUnique({ where })
    if (seen && existing?.updatedAt.getTime() !== seen.updatedAt) return existing
    if (!existing) {
      return tx.event.upsert({
        where,
        update: data,
        create: { ...data, userId, source, externalId }
      })
    }
    if (isUnpublishedEvent(existing)) return existing

    // Races on Intervals.icu take one day, so a longer event keeps its length from here.
    const incoming = {
      ...data,
      ...(existing.endDate && { endDate: movedEventEnd(existing, data.date) })
    }
    const changes = Object.fromEntries(
      Object.entries(incoming).filter(
        ([key, value]) =>
          value !== undefined && !isSameValue(existing[key as keyof typeof existing], value)
      )
    )
    if (Object.keys(changes).length === 0) return existing

    // Nothing is written when the athlete has saved an edit since it was read.
    await tx.event.updateMany({
      where: { id: existing.id, updatedAt: existing.updatedAt },
      data: changes
    })
    return existing
  }
}
