import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { completeProfileRecommendation } from '../../server/utils/recommendation-actions'
import { workoutRepository } from '../../server/utils/repositories/workoutRepository'
import { workoutStreamRepository } from '../../server/utils/repositories/workoutStreamRepository'
import { thresholdDetectionService } from '../../server/utils/services/thresholdDetectionService'
import wipe from '../../server/api/profile/synced-activities.delete'

vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
})
vi.mock('../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'corrected-thresholds-user' } })
}))
vi.mock('../../server/utils/acting-as-athlete', () => ({ rejectWhileActingAsAthlete: vi.fn() }))
vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))
vi.mock('../../server/utils/workout-insight-email', () => ({ queueThresholdUpdateEmail: vi.fn() }))

const userId = 'corrected-thresholds-user'
const time = Array.from({ length: 3601 }, (_, second) => second)
const record = (workoutId: string, watts: number) =>
  workoutStreamRepository.upsert(workoutId, { time, watts: time.map(() => watts) })
const milestones = async () =>
  (
    await prisma.metricHistory.findMany({
      where: { userId, type: 'FTP', source: 'AUTOMATIC' },
      orderBy: { value: 'asc' }
    })
  ).map(({ value }) => value)
const cards = async () =>
  (await prisma.recommendation.findMany({ where: { userId } })).map(({ status, history }) => [
    status,
    (history as { newValue: number }).newValue
  ])
const accept = async () => {
  const { id } = await prisma.recommendation.findFirstOrThrow({ where: { userId } })
  return completeProfileRecommendation(userId, id)
}
const addRide = (id: string, source = 'intervals') =>
  prisma.workout.create({
    data: {
      id,
      userId,
      source,
      externalId: id,
      type: 'Ride',
      title: 'Ride',
      date: new Date(Date.now() - 86_400_000),
      durationSec: 3600
    }
  })

const clear = () => prisma.user.deleteMany({ where: { id: userId } })
beforeEach(async () => {
  await clear()
  await prisma.user.create({ data: { id: userId, email: `${userId}@example.test`, ftp: 240 } })
  await prisma.sportSettings.create({
    data: { userId, name: 'Default', isDefault: true, types: [], ftp: 240, externalId: userId }
  })
  await addRide('faulty')
  await record('faulty', 300)
  await thresholdDetectionService.detectThresholdIncreases('faulty')
})
afterAll(async () => {
  await clear()
  await prisma.$disconnect()
})

describe('a threshold detected in a faulty recording (CW-1540)', () => {
  it('goes when the recording is corrected', async () => {
    expect([await cards(), await milestones()]).toEqual([[['ACTIVE', 285]], [285]])
    await record('faulty', 300)
    expect([await cards(), await milestones()]).toEqual([[['ACTIVE', 285]], [285]])
    await record('faulty', 240)
    expect([await cards(), await milestones()]).toEqual([[], []])
  })

  it.each([
    ['without its power', { watts: null }],
    ['cut off', { time: time.slice(0, 1500), watts: time.slice(0, 1500).map(() => 200) }],
    ['with dropouts', { watts: time.map((second) => (second < 900 ? 300 : 0)) }],
    [
      'thinned out',
      {
        time: time.filter((second) => second % 10 === 0),
        watts: time.filter((second) => second % 10 === 0).map(() => 297)
      }
    ]
  ])('stays when the recording comes back %s', async (_name, data) => {
    await workoutStreamRepository.upsert('faulty', data)
    expect([await cards(), await milestones()]).toEqual([[['ACTIVE', 285]], [285]])
    expect(await accept()).toMatchObject({ success: true })
  })

  it('stays when the same data is saved again and would be read otherwise by now', async () => {
    await prisma.metricHistory.updateMany({ where: { userId }, data: { value: 290 } })
    await record('faulty', 300)
    expect([await cards(), await milestones()]).toEqual([[['ACTIVE', 285]], [290]])
  })

  it('gives way to the smaller improvement that the corrected recording shows', async () => {
    await record('faulty', 270)
    expect(await cards()).toEqual([['ACTIVE', 257]])
    expect(await milestones()).toEqual([257])
    expect(await accept()).toMatchObject({ success: true })
  })

  it('cannot be accepted when the correction was not noticed', async () => {
    await prisma.workoutStreamV2.update({
      where: { workoutId: 'faulty' },
      data: { watts: time.map(() => 240) }
    })
    expect(await accept()).toMatchObject({ code: 'conflict' })
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).ftp).toBe(240)
    expect(await cards()).toEqual([['ACTIVE', 285]])
  })

  it('goes with the workout, unlike an accepted or entered one', async () => {
    await prisma.metricHistory.create({
      data: { userId, type: 'LTHR', value: 165, source: 'MANUAL', workoutId: 'faulty' }
    })
    expect(await prisma.userNotification.count({ where: { userId } })).toBeGreaterThan(0)
    await workoutRepository.delete('faulty', userId)
    expect(await prisma.userNotification.count({ where: { userId } })).toBe(0)
    expect([await cards(), await milestones()]).toEqual([[], []])
    expect(await prisma.metricHistory.count({ where: { userId, source: 'MANUAL' } })).toBe(1)

    await addRide('good')
    await record('good', 300)
    await thresholdDetectionService.detectThresholdIncreases('good')
    expect(await accept()).toMatchObject({ success: true })
    await record('good', 240)
    await workoutRepository.delete('good', userId)
    expect([await cards(), await milestones()]).toEqual([[['COMPLETED', 285]], [285]])
  })

  it('goes with all imported activities, but not with an entered one', async () => {
    const detect = vi.spyOn(thresholdDetectionService, 'detectThresholdIncreases')
    await addRide('entered', 'manual')
    await prisma.metricHistory.create({
      data: { userId, type: 'FTP', value: 250, workoutId: 'entered' }
    })
    await (wipe as any)({})
    expect([await cards(), await milestones()]).toEqual([[], [250]])
    expect(detect).not.toHaveBeenCalled()
  })
})
