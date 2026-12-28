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

it('removes the imported copies in Measurements and keeps the entries of the athlete', async () => {
  const history = [imported]
  const wiped = await addDay(1, { weight: 82, rawJson: {}, history })
  await addWeight(wiped.id, 1, {})
  await addWeight(wiped.id, 1, { metricKey: 'body_fat_pct', unit: 'pct', value: 20 })
  const corrected = await addDay(2, { weight: 82, rawJson: {}, history })
  await addWeight(corrected.id, 2, { value: 72, customMetrics: correctedFrom(82) })
  await addWeight(corrected.id, 2, { source: 'intervals' })
  // Entered in our own app, which writes under its client name
  const app = 'oauth:app'
  const typed = await addDay(3, {
    weight: 71,
    history: [{ source: app, athleteEntry: true, changes: 'created', changedFields: ['weight'] }]
  })
  await addWeight(typed.id, 3, { source: app, value: 71 })
  await addWeight('an-earlier-wipe', 4, {})
  await addWeight('an-earlier-wipe', 4, { source: app, value: 70 })
  await addWeight(wiped.id, 5, { source: 'manual_measurement', sourceRefType: null, value: 69 })

  await wipe({ context: {} })

  const left = await prisma.bodyMeasurementEntry.findMany({
    where: { userId },
    orderBy: { recordedAt: 'asc' }
  })
  expect(left.map((entry) => entry.value)).toEqual([72, 71, 70, 69])
})

it('shows a measurement that was moved to a day when only that day is read', async () => {
  const from = await addDay(1, { weight: 82 })
  const to = await addDay(2, { hrv: 50 })
  await addWeight(from.id, 2, { customMetrics: correctedFrom(82) })

  expect((await applyMeasurementCorrections(userId, [to]))[0]!.weight).toBe(82)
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

it('keeps a measurement that is corrected while the wipe runs', async () => {
  const row = await addDay(1, { weight: 82, rawJson: {}, history: [imported] })
  const entry = await addWeight(row.id, 1, {})

  let wiping: Promise<unknown> | undefined
  await prisma.$transaction(
    async (tx) => {
      await tx.bodyMeasurementEntry.update({
        where: { id: entry.id },
        data: { value: 72, customMetrics: correctedFrom(82) }
      })
      wiping = wipe({ context: {} })
      // Commit only once the wipe waits for this row
      await vi.waitFor(async () => {
        const [{ count }] = await prisma.$queryRaw<
          { count: bigint }[]
        >`SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock'`
        expect(Number(count)).toBeGreaterThan(0)
      })
    },
    { timeout: 30_000 }
  )
  await wiping

  expect(await prisma.bodyMeasurementEntry.findMany({ where: { userId } })).toMatchObject([
    { id: entry.id, value: 72 }
  ])
  expect(await weights()).toEqual([72])
})
