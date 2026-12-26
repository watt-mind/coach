import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { Prisma } from '@prisma/client'
import { prisma } from '../../server/utils/db'
import { applyMeasurementCorrections } from '../../server/utils/services/bodyMeasurementService'

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.mock('../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'wellness-wipe' })
}))
vi.mock('../../server/utils/acting-as-athlete', () => ({ rejectWhileActingAsAthlete: () => {} }))

const userId = 'wellness-wipe'
const otherId = 'wellness-wipe-other'
const imported = { source: 'garmin', changes: 'created' }
const day = (number: number) => new Date(Date.UTC(2026, 4, number))
const clean = () => prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } })

const addDay = (number: number, data: Partial<Prisma.WellnessUncheckedCreateInput>) =>
  prisma.wellness.create({ data: { userId, date: day(number), ...data } })

const addWeight = (
  wellnessId: string,
  number: number,
  data: Partial<Prisma.BodyMeasurementEntryUncheckedCreateInput>
) =>
  prisma.bodyMeasurementEntry.create({
    data: {
      userId,
      recordedAt: day(number),
      metricKey: 'weight',
      value: 82,
      unit: 'kg',
      source: 'garmin',
      sourceRefType: 'wellness',
      sourceRefId: wellnessId,
      ...data
    }
  })
const correctedFrom = (value: number) => ({ userEdited: true, previousValues: [value] })

const weights = async () => {
  const rows = await prisma.wellness.findMany({ where: { userId }, orderBy: { date: 'asc' } })
  return (await applyMeasurementCorrections(userId, rows)).map((row) => row.weight)
}

let wipe: (event: unknown) => Promise<any>
beforeAll(async () => {
  await clean()
  wipe = (await import('../../server/api/profile/wellness.delete')).default as any
}, 30_000)
beforeEach(async () => {
  await clean()
  await prisma.user.createMany({
    data: [userId, otherId].map((id) => ({ id, email: `${id}@example.test` }))
  })
})
afterAll(async () => {
  await clean()
  await prisma.$disconnect()
})

it('wipes the imported data and keeps what the athlete entered', async () => {
  await addDay(1, { hrv: 50, rawJson: { hrv: 50 }, history: [imported] })
  await addDay(2, { hrv: 50, rawJson: { hrv: 50 } })
  await addDay(3, { hrv: 50, rawJson: { hrv: 50 }, history: [] })
  await addDay(4, { comments: 'Entered before there was a history' })
  await addDay(5, {
    hrv: 50,
    injury: 'Knee',
    rawJson: { hrv: 50 },
    history: [
      imported,
      { source: 'manual_edit', changedFields: ['injury'], changes: { injury: { new: 'Knee' } } }
    ],
    aiAnalysisJson: { status: 'READY' },
    aiAnalysisStatus: 'COMPLETED'
  })
  const corrected = await addDay(6, {
    hrv: 50,
    weight: 82,
    rawJson: { weight: 82 },
    history: [imported]
  })
  await addWeight(corrected.id, 6, { value: 72, customMetrics: correctedFrom(82) })
  await prisma.wellness.create({ data: { userId: otherId, date: day(1), hrv: 50, rawJson: {} } })
  await prisma.dailyMetric.create({ data: { userId, date: day(1), source: 'whoop' } })

  const result = await wipe({ context: {} })

  expect(result.counts).toEqual({ wellness: 5, dailyMetrics: 1 })
  const rows = await prisma.wellness.findMany({ where: { userId }, orderBy: { date: 'asc' } })
  expect(rows.map((row) => row.date.getUTCDate())).toEqual([4, 5, 6])
  expect(rows[1]).toMatchObject({
    hrv: null,
    injury: 'Knee',
    rawJson: null,
    aiAnalysisJson: null,
    aiAnalysisStatus: 'NOT_STARTED'
  })
  expect(rows[2]).toMatchObject({ hrv: null, weight: 72 })
  expect(await prisma.wellness.count({ where: { userId: otherId } })).toBe(1)
})

it('shows days with the weight as corrected, deleted or moved in Measurements', async () => {
  const days = []
  for (const number of [1, 2, 3, 4, 5, 6]) {
    days.push(await addDay(number, { weight: number === 4 ? null : 82 }))
  }
  await addWeight(days[0]!.id, 1, { value: 72, customMetrics: correctedFrom(82) })
  await addWeight(days[1]!.id, 2, { isDeleted: true, customMetrics: correctedFrom(82) })
  await addWeight(days[2]!.id, 4, { customMetrics: correctedFrom(82) })
  // Another device measured the same, and only one of the two was deleted
  await addWeight(days[4]!.id, 5, { isDeleted: true, customMetrics: correctedFrom(82) })
  await addWeight(days[4]!.id, 5, { source: 'intervals' })
  // Entered again on the day itself after the correction
  await addWeight(days[5]!.id, 6, { value: 72, customMetrics: correctedFrom(82) })
  await addWeight(days[5]!.id, 6, { source: 'manual_edit' })

  expect(await weights()).toEqual([72, null, null, 82, 82, 82])
})

it('shows a new reading after a correction', async () => {
  const row = await addDay(1, { weight: 83 })
  await addWeight(row.id, 1, { value: 83, customMetrics: correctedFrom(82) })

  expect(await weights()).toEqual([83])
})
