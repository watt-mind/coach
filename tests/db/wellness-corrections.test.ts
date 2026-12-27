import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { withoutClearedMetrics } from '../../server/utils/cleared-legacy-metrics'
import { prisma } from '../../server/utils/db'
import { wellnessRepository } from '../../server/utils/repositories/wellnessRepository'

const userId = 'wellness-corrections'
const day = (date: string) => new Date(`2026-03-${date}T00:00:00Z`)
const clean = () => prisma.user.deleteMany({ where: { id: userId } })

beforeEach(async () => {
  await clean()
  await prisma.user.create({ data: { id: userId, email: `${userId}@example.test` } })
})
afterAll(async () => {
  await clean()
  await prisma.$disconnect()
})

describe('corrections of a past wellness day', () => {
  const analysed = (date: string) => ({
    userId,
    date: day(date),
    aiAnalysisStatus: 'COMPLETED',
    aiAnalysisJson: { executive_summary: date }
  })
  const statuses = async () =>
    (await prisma.wellness.findMany({ where: { userId }, orderBy: { date: 'asc' } })).map(
      (record) => record.aiAnalysisStatus
    )

  it('drops the later analyses that averaged the corrected HRV', async () => {
    await prisma.wellness.createMany({
      data: [
        analysed('01'),
        { ...analysed('02'), hrv: 100 },
        analysed('03'),
        { ...analysed('03'), date: new Date('2026-04-01T00:00:00Z') }
      ]
    })
    await wellnessRepository.upsert(
      userId,
      day('02'),
      { userId, date: day('02'), hrv: 40 },
      { hrv: 40 },
      'manual'
    )
    // April 1 is further off than the 30 days of history
    expect(await statuses()).toEqual(['COMPLETED', 'NOT_STARTED', 'NOT_STARTED', 'COMPLETED'])
  })

  it('keeps analyses that hold the corrected night only in a 30-day average', async () => {
    await prisma.wellness.createMany({
      data: [{ ...analysed('02'), sleepHours: 7 }, analysed('06'), analysed('07')]
    })
    await wellnessRepository.upsert(
      userId,
      day('02'),
      { userId, date: day('02'), sleepHours: 8 },
      { sleepHours: 8 },
      'manual'
    )
    expect(await statuses()).toEqual(['NOT_STARTED', 'NOT_STARTED', 'COMPLETED'])
  })

  it('drops the analyses of two weeks that name a corrected injury', async () => {
    await prisma.wellness.createMany({
      data: [{ ...analysed('02'), injury: '4' }, analysed('16'), analysed('17')]
    })
    await wellnessRepository.upsert(
      userId,
      day('02'),
      { userId, date: day('02'), injury: 'Knee' },
      { injury: 'Knee' },
      'manual'
    )
    expect(await statuses()).toEqual(['NOT_STARTED', 'NOT_STARTED', 'COMPLETED'])
  })

  it('keeps the later analyses after an import', async () => {
    await prisma.wellness.createMany({ data: [{ ...analysed('02'), hrv: 100 }, analysed('03')] })
    await wellnessRepository.upsert(
      userId,
      day('02'),
      { userId, date: day('02'), hrv: 40 },
      { hrv: 40 },
      'intervals'
    )
    expect(await statuses()).toEqual(['NOT_STARTED', 'COMPLETED'])
  })

  it('does not read a cleared value from the legacy metrics', async () => {
    const cleared = { source: 'manual_edit', changedFields: ['hrv', 'sleepHours'] }
    await prisma.wellness.create({ data: { userId, date: day('02'), history: [cleared] } })
    const metric = { hrv: 60, restingHr: 50, hoursSlept: 7 }
    expect(
      await withoutClearedMetrics(userId, [
        { date: day('01'), ...metric },
        { date: day('02'), ...metric }
      ])
    ).toEqual([
      { date: day('01'), ...metric },
      { date: day('02'), hrv: null, restingHr: 50, hoursSlept: null }
    ])
  })
})
