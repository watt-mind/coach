import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { athleteMetricsService } from '../../server/utils/athleteMetricsService'
import { prisma } from '../../server/utils/db'
import { calculateFirstPowerLoads } from '../../server/utils/first-power-loads'
import { normalizeTSS } from '../../server/utils/normalize-tss'
import { completeProfileRecommendation } from '../../server/utils/recommendation-actions'
import { profileUpdateService } from '../../server/utils/services/profileUpdateService'
import { dispatchTask } from '../../server/utils/task-dispatcher'

vi.mock('../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn(async () => ({})),
  getTaskDriver: () => 'trigger'
}))

const userId = 'first-power-loads-user'
const time = Array.from({ length: 3600 }, (_, second) => second)

/** An hour at 200 W without heart rate, which is estimated at 36. */
const addWorkout = async (id: string, values: object = {}) => {
  await prisma.workout.create({
    data: {
      id: `first-power-${id}`,
      userId,
      externalId: id,
      source: 'garmin',
      date: new Date(Date.UTC(2026, 5, 10, 8)),
      title: id,
      type: 'Ride',
      durationSec: 3600,
      ...values
    }
  })
  await prisma.workoutStreamV2.create({
    data: { workoutId: `first-power-${id}`, time, watts: time.map(() => 200) }
  })
  await normalizeTSS(`first-power-${id}`, userId)
}
const load = async (id: string) =>
  (await prisma.workout.findUniqueOrThrow({ where: { id: `first-power-${id}` } })).tss
const jobs = (task = 'calculate-first-power-loads') =>
  vi
    .mocked(dispatchTask)
    .mock.calls.filter(([name]) => name === task)
    .map(([, payload]) => payload)
const runJobs = async () => {
  for (const payload of jobs()) await calculateFirstPowerLoads(payload)
  vi.mocked(dispatchTask).mockClear()
}
const addProfile = (type: string, ftp: number | null) =>
  prisma.sportSettings.create({
    data: { userId, name: type, types: [type], source: 'system', externalId: type, ftp }
  })
const setProfileFtp = (id: string, ftp: number) =>
  profileUpdateService.updateSportSettings(userId, [{ id, ftp }])

beforeEach(async () => {
  vi.mocked(dispatchTask).mockClear()
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.user.create({ data: { id: userId, email: `${userId}@example.test` } })
})
afterEach(async () => {
  await prisma.user.deleteMany({ where: { id: userId } })
})

it('works out the estimated loads once the first FTP is entered (CW-1633)', async () => {
  await addWorkout('ride')
  await addWorkout('later', { date: new Date(Date.UTC(2026, 5, 12, 8)) })
  await addWorkout('entered', { tss: 80, manuallyEditedFields: ['tss'] })
  await addWorkout('provider', { tss: 55 })
  await addWorkout('run', { type: 'Run' })
  expect(await load('ride')).toBe(36)

  await athleteMetricsService.updateMetrics(userId, { ftp: 200 })
  expect(jobs()).toEqual([{ userId, types: ['Ride'] }])
  const [job] = jobs()
  await runJobs()
  const loads = async () =>
    Promise.all(['ride', 'later', 'entered', 'provider', 'run'].map((id) => load(id)))
  expect(await loads()).toEqual([100, 100, 80, 55, 36])

  // Repeated, it finds nothing left to do
  expect(await calculateFirstPowerLoads(job)).toEqual({ changedCount: 0 })
  expect(jobs('recalculate-training-load')).toEqual([])

  // A later change leaves earlier rides alone
  await athleteMetricsService.updateMetrics(userId, { ftp: 250 })
  expect(jobs()).toEqual([])
  expect(await loads()).toEqual([100, 100, 80, 55, 36])
})

it('has the fitness curve follow from the first changed day', async () => {
  await addWorkout('ride')
  await athleteMetricsService.updateMetrics(userId, { ftp: 200 })
  const [job] = jobs()
  vi.mocked(dispatchTask).mockClear()
  expect(await calculateFirstPowerLoads(job)).toEqual({ changedCount: 1 })
  expect(jobs('recalculate-training-load')).toHaveLength(1)
  const names = vi.mocked(dispatchTask).mock.calls.map(([name]) => name)
  expect(new Set(names)).toEqual(new Set(['recalculate-training-load']))
})

it('covers the first FTP of one other sport, but not a value taken over from cycling', async () => {
  await athleteMetricsService.updateMetrics(userId, { ftp: 250 })
  const run = await addProfile('Run', 250)
  await addProfile('Rowing', 250)
  await addWorkout('run', { type: 'Run' })
  await addWorkout('row', { type: 'Rowing' })
  expect(await load('run')).toBe(36)

  await setProfileFtp(run.id, 400)
  await runJobs()
  expect(await load('run')).toBe(25)
  expect(await load('row')).toBe(36)

  // The value of the rowing profile only looks like one of its own now
  await athleteMetricsService.updateMetrics(userId, { ftp: 240 })
  expect(jobs()).toEqual([])
})

it('covers an FTP that is entered in the sport settings', async () => {
  await addWorkout('ride')
  const { id } = await prisma.sportSettings.findFirstOrThrow({
    where: { userId, isDefault: true }
  })
  await setProfileFtp(id, 200)
  await runJobs()
  expect(await load('ride')).toBe(100)
})

it('covers a detected FTP that the athlete accepts', async () => {
  await addWorkout('ride')
  const { id } = await prisma.recommendation.create({
    data: {
      userId,
      sourceType: 'workout',
      metric: 'FTP',
      title: 'New FTP',
      description: '200 W',
      priority: 'high',
      period: 7,
      status: 'ACTIVE',
      history: { newValue: 200, workoutType: 'Ride' }
    }
  })
  expect(await completeProfileRecommendation(userId, id)).toMatchObject({ success: true })
  await runJobs()
  expect(await load('ride')).toBe(100)
})

it('keeps the estimate of a ride after an FTP was cleared', async () => {
  await athleteMetricsService.updateMetrics(userId, { ftp: 200 })
  await athleteMetricsService.updateMetrics(userId, { ftp: null })
  await prisma.metricHistory.updateMany({
    where: { userId },
    data: { date: new Date('2026-06-01') }
  })
  await prisma.metricHistory.deleteMany({ where: { userId, value: { gt: 0 } } })
  await addWorkout('ride')
  await athleteMetricsService.updateMetrics(userId, { ftp: 220 })
  await runJobs()
  expect(await load('ride')).toBe(36)
})
