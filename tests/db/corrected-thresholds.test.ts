import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { completeProfileRecommendation } from '../../server/utils/recommendation-actions'
import { workoutRepository } from '../../server/utils/repositories/workoutRepository'
import { workoutStreamRepository } from '../../server/utils/repositories/workoutStreamRepository'
import { thresholdDetectionService } from '../../server/utils/services/thresholdDetectionService'
import wipe from '../../server/api/profile/synced-activities.delete'
import { queueThresholdUpdateEmail } from '../../server/utils/workout-insight-email'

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
  vi.mocked(queueThresholdUpdateEmail).mockClear()
  await clear()
  await prisma.user.create({ data: { id: userId, email: `${userId}@example.test`, ftp: 240 } })
  await prisma.sportSettings.create({
    data: { userId, name: 'Default', isDefault: true, types: [], ftp: 240, externalId: userId }
  })
  await addRide('faulty')
  await record('faulty', 300)
  await thresholdDetectionService.detectThresholdIncreases('faulty')
  vi.mocked(queueThresholdUpdateEmail).mockClear()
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

  it('keeps the accepted value and withdraws a later one that is disproved', async () => {
    expect(await accept()).toMatchObject({ success: true })
    await record('faulty', 320)
    expect(await milestones()).toEqual([285, 304])
    await record('faulty', 300)
    expect([await cards(), await milestones()]).toEqual([[['COMPLETED', 285]], [285]])
  })

  it.each([
    ['recent', 1, [['ACTIVE', 285]]],
    ['old', 40, []]
  ])(
    'is found when the power of a %s analyzed ride is corrected',
    async (_name, daysAgo, found) => {
      await clear()
      await prisma.user.create({ data: { id: userId, email: `${userId}@example.test`, ftp: 250 } })
      await addRide('weak')
      await record('weak', 240)
      await prisma.workout.update({
        where: { id: 'weak' },
        data: {
          aiAnalysisStatus: 'COMPLETED',
          date: new Date(Date.now() - daysAgo * 86_400_000)
        }
      })
      await record('weak', 240)
      expect(await cards()).toEqual([])

      await record('weak', 300)

      expect(await cards()).toEqual(found)
      expect(queueThresholdUpdateEmail).not.toHaveBeenCalled()
    }
  )

  describe('after the athlete lowered the threshold on purpose', () => {
    const ftpIs = async (value: number, oldValue?: number) => {
      await prisma.user.update({ where: { id: userId }, data: { ftp: value } })
      await prisma.sportSettings.updateMany({ where: { userId }, data: { ftp: value } })
      if (oldValue) {
        await prisma.metricHistory.create({
          data: { userId, type: 'FTP', value, oldValue, source: 'MANUAL' }
        })
      }
    }
    const analyzedAt = async (ftp: number, watts: number) => {
      await clear()
      await prisma.user.create({ data: { id: userId, email: `${userId}@example.test`, ftp } })
      await prisma.sportSettings.create({
        data: { userId, name: 'Default', isDefault: true, types: [], ftp, externalId: userId }
      })
      await addRide('ride')
      await record('ride', watts)
      await prisma.workout.update({
        where: { id: 'ride' },
        data: { aiAnalysisStatus: 'COMPLETED' }
      })
    }

    it('offers nothing that was no improvement when the ride was analyzed', async () => {
      await analyzedAt(250, 250)
      await ftpIs(220, 250)
      await record('ride', 256)
      expect(await cards()).toEqual([])
      await record('ride', 300)
      expect(await cards()).toEqual([['ACTIVE', 285]])
    })

    it('offers nothing for a watt more after another sync', async () => {
      await analyzedAt(250, 263)
      await record('ride', 264)
      expect(await cards()).toEqual([])
    })

    it('offers nothing when a change that was not logged is the only reason', async () => {
      await analyzedAt(250, 250)
      await ftpIs(220)
      await record('ride', 251)
      expect(await cards()).toEqual([])
    })

    it.each([270, 304])('offers nothing in place of an accepted value at %i W', async (watts) => {
      expect(await accept()).toMatchObject({ success: true })
      await ftpIs(240)
      await record('faulty', watts)
      expect(await cards()).toEqual([['COMPLETED', 285]])
    })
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

describe('a sensor channel that arrives after the analysis', () => {
  const both = (watts: number, bpm: number) => ({
    time,
    watts: time.map(() => watts),
    heartrate: time.map(() => bpm)
  })
  const analyzed = async (
    profile: { ftp?: number; lthr?: number },
    recording: Record<string, unknown>
  ) => {
    await clear()
    await prisma.user.create({ data: { id: userId, email: `${userId}@example.test`, ...profile } })
    await prisma.sportSettings.create({
      data: { userId, name: 'Default', isDefault: true, types: [], externalId: userId, ...profile }
    })
    await addRide('ride')
    await workoutStreamRepository.upsert('ride', recording)
    await prisma.workout.update({
      where: { id: 'ride' },
      data: { aiAnalysisStatus: 'COMPLETED' }
    })
    vi.mocked(queueThresholdUpdateEmail).mockClear()
  }
  const ftpCards = async () =>
    (await prisma.recommendation.findMany({ where: { userId, metric: 'FTP' } })).length

  it('brings no FTP back that was lowered on purpose', async () => {
    await analyzed({ ftp: 250 }, { time, watts: time.map(() => 250) })
    await prisma.user.update({ where: { id: userId }, data: { ftp: 220 } })
    await prisma.sportSettings.updateMany({ where: { userId }, data: { ftp: 220 } })

    await workoutStreamRepository.upsert('ride', both(250, 150))

    expect(await ftpCards()).toBe(0)
    // The first LTHR, which the new heart rate does show, is still announced
    expect(vi.mocked(queueThresholdUpdateEmail).mock.calls.map(([email]) => email.metric)).toEqual([
      'LTHR'
    ])
  })

  it('announces no FTP for a watt more next to a late heart rate', async () => {
    await analyzed({ ftp: 250, lthr: 160 }, { time, watts: time.map(() => 263) })

    await workoutStreamRepository.upsert('ride', both(264, 162))

    expect(await ftpCards()).toBe(0)
    expect(
      vi.mocked(queueThresholdUpdateEmail).mock.calls.filter(([email]) => email.metric === 'FTP')
    ).toEqual([])
  })

  it('supports a first FTP with a corrected heart rate', async () => {
    await analyzed({ lthr: 160 }, both(300, 100))
    expect(await ftpCards()).toBe(0)

    await workoutStreamRepository.upsert('ride', both(300, 162))

    expect(await ftpCards()).toBe(1)
    expect(queueThresholdUpdateEmail).not.toHaveBeenCalled()
  })

  it.each([
    ['is withdrawn when the corrected heart rate shows an easy ride', 110, 0],
    ['stays when the corrected heart rate still shows the effort', 164, 1]
  ])('a first FTP %s', async (_name, heartrate, cardsLeft) => {
    await analyzed({ lthr: 160 }, both(300, 100))
    await workoutStreamRepository.upsert('ride', both(300, 162))
    expect(await ftpCards()).toBe(1)

    await workoutStreamRepository.upsert('ride', both(300, heartrate))

    expect(await ftpCards()).toBe(cardsLeft)
    expect(queueThresholdUpdateEmail).not.toHaveBeenCalled()
  })

  it('supports a first FTP with a late heart rate', async () => {
    await analyzed({ lthr: 160 }, { time, watts: time.map(() => 300) })

    await workoutStreamRepository.upsert('ride', both(300, 162))

    expect(await ftpCards()).toBe(1)
  })
})
