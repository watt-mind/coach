import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { athleteMetricsService } from '../../server/utils/athleteMetricsService'
import { prisma } from '../../server/utils/db'
import { bodyMeasurementRepository } from '../../server/utils/repositories/bodyMeasurementRepository'
import { wellnessRepository } from '../../server/utils/repositories/wellnessRepository'
import { bodyMeasurementService } from '../../server/utils/services/bodyMeasurementService'
import { GarminService } from '../../server/utils/services/garminService'

const auth = vi.hoisted(() => ({ user: {} as Record<string, unknown> }))
vi.mock('../../server/utils/auth-guard', () => ({ requireAuth: async () => auth.user }))

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params[name])
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('readValidatedBody', async (event: any, parse: any) => parse(event.body))
vi.stubGlobal('createError', (error: any) => Object.assign(new Error(error.message), error))

const userId = 'wellness-write-races'
const DAY = 86_400_000
const today = new Date(new Date().toISOString().slice(0, 10))
const yesterday = new Date(today.getTime() - DAY)
const tomorrow = new Date(today.getTime() + DAY)
const clean = () => prisma.user.deleteMany({ where: { id: userId } })
const getDay = (date = today) =>
  prisma.wellness.findUniqueOrThrow({ where: { userId_date: { userId, date } } })
const profile = () => prisma.user.findUniqueOrThrow({ where: { id: userId } })
const lockProfile = () =>
  prisma.user.updateMany({
    where: { id: userId },
    data: { weight: 75, weightSourceMode: 'PROFILE_LOCK' }
  })

/** A synced weight, also in Measurements, with an analysis written from it. */
async function importDay(date: Date, weight: number, status = 'COMPLETED') {
  const data = { userId, date, weight, hrv: 50 }
  const { record } = await wellnessRepository.upsert(userId, date, data, data, 'withings')
  await bodyMeasurementService.recordWellnessMetrics(userId, record, 'withings')
  await prisma.wellness.update({ where: { id: record.id }, data: { aiAnalysisStatus: status } })
  return record
}
const patchDay = async (id: string, body: object) =>
  (await import('../../server/utils/wellnessPatch')).handleWellnessPatch({
    params: { id },
    body
  } as any)
const patchMeasurement = async (body: object) => {
  const { id } = await prisma.bodyMeasurementEntry.findFirstOrThrow({ where: { userId } })
  const handler = (await import('../../server/api/body-measurements/[id].patch')).default
  return handler({ params: { id }, body } as any)
}

beforeEach(async () => {
  vi.restoreAllMocks()
  await clean()
  auth.user = await prisma.user.create({
    data: { id: userId, email: `${userId}@example.test`, weight: 72.35, timezone: 'UTC' }
  })
})
afterAll(async () => {
  await clean()
  await prisma.$disconnect()
})

describe('a synced weight', () => {
  const sync = () =>
    athleteMetricsService.updateMetrics(
      userId,
      { weight: 72.35, date: today },
      { weightUpdateSource: 'sync' }
    )
  /** Runs `change` after the sync has read the profile and the day. */
  const duringSync = (change: () => Promise<unknown>) => {
    const findUnique = prisma.user.findUnique.bind(prisma.user)
    vi.spyOn(prisma.user, 'findUnique').mockImplementation((async (args: any) => {
      const found = await findUnique(args)
      // The read of the old thresholds is the last one before the sync writes
      if (args.select?.ftp && args.select?.lthr) {
        vi.mocked(prisma.user.findUnique).mockRestore()
        await change()
      }
      return found
    }) as any)
  }

  it('does not replace a correction that was saved during the sync', async () => {
    const { id } = await importDay(today, 72.35)
    duringSync(() => patchDay(id, { weight: 70 }))
    await sync()

    expect((await getDay()).weight).toBe(70)
    expect((await profile()).weight).toBe(70)
  })

  it('does not replace a profile weight that was locked during the sync', async () => {
    await importDay(today, 72.35)
    duringSync(lockProfile)
    await sync()

    expect((await profile()).weight).toBe(75)
  })

  it('is stored for a day without a record', async () => {
    await sync()
    expect((await getDay()).weight).toBe(72.35)
  })

  it('is not taken out of a profile that was locked in the meantime', async () => {
    vi.spyOn(bodyMeasurementRepository, 'getLatestForMetric').mockImplementationOnce(async () => {
      await lockProfile()
      return null
    })
    await athleteMetricsService.releaseSyncedWeight(userId, 72.35)
    expect((await profile()).weight).toBe(75)
  })

  it.each(['measurement', 'wellness day'])(
    'leaves the profile when its %s moves to tomorrow',
    async (kind) => {
      const { id } = await importDay(today, 72.35)
      if (kind === 'measurement') await patchMeasurement({ recordedAt: tomorrow.toISOString() })
      else await patchDay(id, { date: tomorrow.toISOString() })
      expect((await profile()).weight).toBeNull()
    }
  )
})

describe('wellness analyses after a correction in Measurements', () => {
  it.each(['COMPLETED', 'PROCESSING'])('drops one that is %s', async (status) => {
    await importDay(today, 80, status)
    await patchMeasurement({ value: 70 })
    expect((await getDay()).aiAnalysisStatus).toBe('NOT_STARTED')
  })

  it('drops those of both days when a weight moves', async () => {
    await importDay(today, 80)
    await prisma.wellness.createMany({
      data: [yesterday, new Date(today.getTime() - 2 * DAY)].map((date) => ({
        userId,
        date,
        aiAnalysisStatus: 'COMPLETED'
      }))
    })
    await patchMeasurement({ recordedAt: yesterday.toISOString() })
    const days = await prisma.wellness.findMany({ where: { userId }, orderBy: { date: 'desc' } })
    expect(days.map((day) => day.aiAnalysisStatus)).toEqual([
      'NOT_STARTED',
      'NOT_STARTED',
      'COMPLETED'
    ])
  })

  it('keeps one when only the note of the measurement changes', async () => {
    await importDay(today, 80)
    await patchMeasurement({ notes: 'After breakfast' })
    expect((await getDay()).aiAnalysisStatus).toBe('COMPLETED')
  })

  it('answers a wellness edit with the corrected weight', async () => {
    const { id } = await importDay(today, 80)
    await patchMeasurement({ value: 70 })
    expect((await patchDay(id, { comments: 'Slept well' })).wellness.weight).toBe(70)
    expect((await getDay()).weight).toBe(80)
  })
})

it('drops a running analysis of today when yesterday is corrected', async () => {
  const { id } = await importDay(yesterday, 80)
  await importDay(today, 80, 'PROCESSING')
  await patchDay(id, { hrv: 80 })
  expect((await getDay()).aiAnalysisStatus).toBe('NOT_STARTED')
})

describe('Garmin deliveries that arrive together', () => {
  const at = (hour: number) => today.getTime() / 1000 + hour * 3600

  it('average all their samples', async () => {
    const part = (hour: number, value: number) => ({
      calendarDate: today.toISOString().slice(0, 10),
      startTimeInSeconds: at(hour),
      timeOffsetSpo2Values: { 0: value }
    })
    await Promise.all([
      GarminService.processPulseOx(userId, [part(0, 94)]),
      GarminService.processPulseOx(userId, [part(1, 98)])
    ])
    expect((await getDay()).spO2).toBe(96)
  })

  it.each([
    [8, 9],
    [9, 8]
  ])('keep the last weigh-in (%s h first)', async (...hours) => {
    await Promise.all(
      hours.map((hour) =>
        GarminService.processBodyComp(userId, [
          { measurementTimeInSeconds: at(hour), weightInGrams: hour === 9 ? 71000 : 72000 }
        ])
      )
    )
    expect((await getDay()).weight).toBe(71)
    const entries = await prisma.bodyMeasurementEntry.findMany({ where: { userId } })
    expect(entries.map((entry) => entry.value)).toEqual([71])
  })
})
