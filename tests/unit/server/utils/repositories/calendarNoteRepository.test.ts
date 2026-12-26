import { beforeEach, describe, expect, it, vi } from 'vitest'
import { calendarNoteRepository } from '../../../../../server/utils/repositories/calendarNoteRepository'
import { prisma } from '../../../../../server/utils/db'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    calendarNote: {
      findMany: vi.fn()
    }
  }
}))

describe('calendarNoteRepository.getForUser date range filtering', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.calendarNote.findMany).mockResolvedValue([])
  })

  it('requires single-day notes without endDate to fall on or after startDate when both bounds are given', async () => {
    const startDate = new Date('2026-06-01T00:00:00.000Z')
    const endDate = new Date('2026-06-30T00:00:00.000Z')

    await calendarNoteRepository.getForUser('user-1', { startDate, endDate })

    expect(prisma.calendarNote.findMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        AND: [
          { startDate: { lte: endDate } },
          {
            OR: [{ endDate: null, startDate: { gte: startDate } }, { endDate: { gte: startDate } }]
          }
        ]
      },
      orderBy: { startDate: 'asc' }
    })
  })

  it('requires single-day notes without endDate to fall on or after startDate when only startDate is given', async () => {
    const startDate = new Date('2026-06-01T00:00:00.000Z')

    await calendarNoteRepository.getForUser('user-1', { startDate })

    expect(prisma.calendarNote.findMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        OR: [{ endDate: null, startDate: { gte: startDate } }, { endDate: { gte: startDate } }]
      },
      orderBy: { startDate: 'asc' }
    })
  })
})
