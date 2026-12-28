import { prisma } from '../db'
import type { Prisma } from '@prisma/client'
import { resetAnalysesOfNotes } from '../services/wellnessEventService'

/** Rows of the sync queue that only remember notes the athlete deleted here. Nothing is sent. */
const DELETED_NOTE = { entityType: 'calendar_note', operation: 'HIDE' }

export const calendarNoteRepository = {
  async upsert(
    userId: string,
    source: string,
    externalId: string,
    data: Prisma.CalendarNoteUncheckedCreateInput
  ) {
    const where = { userId_source_externalId: { userId, source, externalId } }
    const before = await prisma.calendarNote.findUnique({ where })
    const note = await prisma.calendarNote.upsert({
      where,
      create: data,
      update: data as Prisma.CalendarNoteUncheckedUpdateInput
    })
    if (before) await resetAnalysesOfNotes(userId, [before], [note])
    return note
  },

  async getForUser(
    userId: string,
    options: {
      startDate?: Date
      endDate?: Date
      orderBy?: Prisma.CalendarNoteOrderByWithRelationInput
      select?: Prisma.CalendarNoteSelect
    } = {}
  ) {
    const where: Prisma.CalendarNoteWhereInput = {
      userId
    }

    if (options.startDate && options.endDate) {
      // Overlap query for ranged notes:
      // note.start <= rangeEnd AND (single-day note.start >= rangeStart OR note.end >= rangeStart)
      where.AND = [
        { startDate: { lte: options.endDate } },
        {
          OR: [
            { endDate: null, startDate: { gte: options.startDate } },
            { endDate: { gte: options.startDate } }
          ]
        }
      ]
    } else if (options.startDate) {
      where.OR = [
        { endDate: null, startDate: { gte: options.startDate } },
        { endDate: { gte: options.startDate } }
      ]
    } else if (options.endDate) {
      where.startDate = { lte: options.endDate }
    }

    return prisma.calendarNote.findMany({
      where,
      orderBy: options.orderBy || { startDate: 'asc' },
      ...(options.select ? { select: options.select } : {})
    })
  },

  async findById(id: string, userId: string) {
    return prisma.calendarNote.findFirst({
      where: {
        id,
        userId
      }
    })
  },

  /**
   * Remembers imported notes that are about to be deleted here. They stay on Intervals.icu, and
   * without this the next import would bring them back. Returns all the notes that match.
   */
  async rememberDeletion(
    tx: Prisma.TransactionClient,
    userId: string,
    where: Prisma.CalendarNoteWhereInput
  ) {
    const found = await tx.calendarNote.findMany({
      where: { ...where, userId }
    })
    const notes = found.filter((note) => note.source === 'intervals')
    if (notes.length === 0) return found
    await tx.syncQueue.createMany({
      data: notes.map(({ id, externalId }) => ({
        ...DELETED_NOTE,
        userId,
        entityId: id,
        payload: { externalId },
        status: 'COMPLETED',
        completedAt: new Date()
      }))
    })
    return found
  },

  /** The Intervals.icu ids of notes that the athlete deleted here. */
  async findDeletedExternalIds(userId: string): Promise<Set<string>> {
    const rows = await prisma.syncQueue.findMany({
      where: { userId, ...DELETED_NOTE },
      select: { payload: true }
    })
    return new Set(rows.map(({ payload }) => String((payload as any)?.externalId)))
  },

  async deleteExternal(userId: string, source: string, externalIds: string[]) {
    const where = { userId, source, externalId: { in: externalIds } }
    const notes = await prisma.calendarNote.findMany({ where })
    if (notes.length === 0) return { count: 0 }
    const deleted = await prisma.calendarNote.deleteMany({ where })
    await resetAnalysesOfNotes(userId, notes)
    return deleted
  }
}
