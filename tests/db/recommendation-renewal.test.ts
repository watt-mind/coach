import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Prisma } from '@prisma/client'
import { prisma } from '../../server/utils/db'
import {
  acceptActivityRecommendation,
  dismissRecommendation
} from '../../server/utils/recommendation-actions'
import {
  findTodaysRecommendationRun,
  isTodaysAdviceObsolete,
  FOLLOW_UP_SOURCE,
  logManualRecommendation,
  recommendationInputs
} from '../../server/utils/recommendation-inputs'
import {
  followUpManualRun,
  isOvertakenInQueue,
  noteManualRunInputs,
  noteRunInputs,
  renewIfChangedDuringRun,
  renewRecommendationAfterSync,
  resumeOvertakenRun,
  type AutomaticRun
} from '../../server/utils/recommendation-renewal'
import { triggerReadinessCheckIfNeeded } from '../../server/utils/services/wellness-analysis'
import { activityRecommendationRepository } from '../../server/utils/repositories/activityRecommendationRepository'
import { dispatchTask, isTaskRunningForUser } from '../../server/utils/task-dispatcher'

vi.mock('../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn(),
  isTaskRunningForUser: vi.fn(async () => false)
}))

// The generation itself needs the job queue.
vi.mock('../../server/utils/planned-workout-structure-trigger', () => ({
  enqueuePlannedWorkoutStructureGeneration: vi.fn(async () => ({ status: 'queued' }))
}))

const userId = 'recommendation-renewal'
const today = new Date('2026-11-09T00:00:00Z')
const day = { where: { userId_date: { userId, date: today } } }

/** What a run stores when it succeeds. */
const advise = (data: { userAccepted?: boolean } = {}) =>
  prisma.activityRecommendation.create({
    data: {
      userId,
      date: today,
      recommendation: 'rest',
      confidence: 1,
      reasoning: 'Tired',
      status: 'COMPLETED',
      ...data
    }
  })
const start = (hasNewWellness: boolean) => {
  vi.setSystemTime(Date.now() + 60_000)
  return renewRecommendationAfterSync(userId, 'UTC', hasNewWellness)
}
/** Two syncs that both read the last run before either of them logs its own. */
const startTwice = () => {
  let waiting = 0
  let release = () => {}
  const bothRead = new Promise<void>((resolve) => (release = resolve))
  const wait = async () => {
    if (++waiting === 2) release()
    await bothRead
    return false
  }
  vi.mocked(isTaskRunningForUser).mockImplementationOnce(wait).mockImplementationOnce(wait)
  return Promise.all([start(true), start(true)])
}
/** The athlete asks for advice, later than the last sync. */
const ask = async () => {
  vi.setSystemTime(Date.now() + 60_000)
  await logManualRecommendation(userId, today)
}
const sync = async (hasNewWellness = true) => {
  const renewal = await start(hasNewWellness)
  if (renewal === 'started') await advise()
  return renewal
}
const setHrv = (hrv: number) => prisma.wellness.update({ ...day, data: { hrv } })
const jobIds = () => vi.mocked(dispatchTask).mock.calls.map(([, , options]) => options?.id)

const clean = async () => {
  await prisma.auditLog.deleteMany({ where: { userId } })
  await prisma.user.deleteMany({ where: { id: userId } })
}

beforeEach(async () => {
  vi.clearAllMocks()
  vi.mocked(isTaskRunningForUser).mockResolvedValue(false)
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-09T09:00:00Z') })
  await clean()
  await prisma.user.create({
    data: {
      id: userId,
      email: `${userId}@example.test`,
      wellness: { create: { date: today, hrv: 60, sleepHours: 7.5, recoveryScore: 70 } },
      workouts: {
        create: {
          externalId: 'ride',
          source: 'manual',
          date: new Date('2026-11-08T10:00:00Z'),
          title: 'Ride',
          durationSec: 3600,
          tss: 30
        }
      },
      plannedWorkouts: {
        create: { externalId: 'plan', date: today, title: 'Intervals', type: 'Ride' }
      }
    }
  })
})
afterEach(() => {
  vi.useRealTimers()
})
afterAll(async () => {
  await clean()
  await prisma.$disconnect()
})

describe("renewing today's recommendation after a webhook (CW-1557)", () => {
  const receive = async (hrv: number) => {
    vi.setSystemTime(Date.now() + 60_000)
    vi.mocked(dispatchTask).mockClear()
    await setHrv(hrv)
    await triggerReadinessCheckIfNeeded(userId)
    const isStarted = vi.mocked(dispatchTask).mock.calls.length > 0
    if (isStarted) await advise()
    return isStarted
  }
  const setAutomatic = (aiAutoAnalyzeReadiness: boolean) =>
    prisma.user.update({
      where: { id: userId },
      data: { aiAutoAnalyzeReadiness, aiConsentGranted: true }
    })
  const change = (data: Prisma.ActivityRecommendationUpdateManyMutationInput) =>
    prisma.activityRecommendation.updateMany({ where: { userId }, data })
  const train = (date: string) =>
    prisma.workout.updateMany({ where: { userId }, data: { date: new Date(date) } })

  beforeEach(() => setAutomatic(true))

  it('renews advice made before the night was measured, and leaves one renewal over', async () => {
    await sync()
    expect(await receive(60)).toBe(false)
    expect(await receive(45)).toBe(true)
    expect(await receive(55)).toBe(true)
    expect(await receive(65)).toBe(false)
    expect(await sync(false)).toBe('started')
    await setHrv(75)
    expect(await sync(false)).toBe('limit-reached')
  })

  it.each<[string, () => Promise<unknown>]>([
    ['the athlete dismissed it', () => change({ status: 'DISMISSED' })],
    ['the athlete accepted it', () => change({ userAccepted: true })],
    ['the athlete trained', () => train('2026-11-09T08:00:00Z')],
    ['the athlete asked for it', ask],
    ['automatic readiness is off', () => setAutomatic(false)]
  ])('leaves the advice when %s', async (_name, happen) => {
    await sync()
    await happen()
    if (happen === ask) await advise()
    expect(await receive(45)).toBe(false)
  })

  it('waits for the night when the day starts with a weight or a pulse', async () => {
    await prisma.wellness.deleteMany({ where: { userId } })
    await sync()
    vi.mocked(dispatchTask).mockClear()
    await prisma.wellness.create({ data: { userId, date: today, weight: 70, restingHr: 50 } })
    await triggerReadinessCheckIfNeeded(userId)
    expect(dispatchTask).not.toHaveBeenCalled()
    expect(await receive(45)).toBe(true)
  })

  it('leaves advice the athlete asked for when a later renewal failed', async () => {
    await ask()
    await advise()
    await setHrv(50)
    expect(await start(true)).toBe('started')
    expect(await receive(45)).toBe(false)
  })

  it('does not renew for other changes, or without advice today', async () => {
    expect(await receive(45)).toBe(false)
    await sync()
    await train('2026-11-07T10:00:00Z')
    await prisma.wellness.update({ ...day, data: { soreness: 8 } })
    expect(await receive(45)).toBe(false)
  })

  it('does not fail the import', async () => {
    await sync()
    vi.mocked(isTaskRunningForUser).mockRejectedValueOnce(new Error('No queue'))
    expect(await receive(45)).toBe(false)
  })
})

describe("renewing today's recommendation after a sync (CW-1349)", () => {
  it('starts one job for each change, also back to earlier values', async () => {
    expect(await sync(false)).toBe('no-new-wellness')
    expect(await sync()).toBe('started')
    expect(await sync()).toBe('current')

    await prisma.wellness.update({ ...day, data: { hrv: 45 } })
    expect(await sync(false)).toBe('started')
    await prisma.wellness.update({ ...day, data: { hrv: 60 } })
    expect(await sync(false)).toBe('started')
    expect(await sync()).toBe('current')

    expect(new Set(jobIds()).size).toBe(3)
  })

  it('uses one job for two syncs at the same time', async () => {
    await startTwice()
    expect(new Set(jobIds()).size).toBe(1)
  })

  it('leaves changes during a run to the next sync', async () => {
    await sync()
    await prisma.wellness.update({ ...day, data: { hrv: 45 } })
    vi.mocked(isTaskRunningForUser).mockResolvedValueOnce(true)
    expect(await sync()).toBe('running')
    expect(await sync(false)).toBe('started')
  })

  it.each<[string, () => Promise<unknown>]>([
    [
      'the load of a workout',
      () => prisma.workout.updateMany({ where: { userId }, data: { tss: 150 } })
    ],
    [
      'the day of a workout',
      () =>
        prisma.workout.updateMany({
          where: { userId },
          data: { date: new Date('2026-11-06T10:00:00Z') }
        })
    ],
    [
      'a skipped workout',
      () =>
        prisma.plannedWorkout.updateMany({
          where: { userId },
          data: { completionStatus: 'SKIPPED' }
        })
    ],
    [
      'an activity linked to the planned workout',
      async () => {
        const planned = await prisma.plannedWorkout.findFirstOrThrow({ where: { userId } })
        await prisma.workout.updateMany({
          where: { userId },
          data: { plannedWorkoutId: planned.id }
        })
      }
    ],
    [
      'a new race',
      () => prisma.event.create({ data: { userId, title: 'Race', date: new Date('2026-11-15') } })
    ],
    [
      'a meal before the workout',
      () => prisma.nutrition.create({ data: { userId, date: today, carbs: 90 } })
    ]
  ])('renews it for %s', async (_name, change) => {
    await sync()
    await change()
    expect(await sync()).toBe('started')
  })

  it('renews it when a race of the next two weeks is moved or deleted (CW-1451)', async () => {
    const race = { userId, title: 'Race', date: new Date('2026-11-15'), priority: 'A' }
    const { id } = await prisma.event.create({ data: race })
    await prisma.event.create({ data: { ...race, date: new Date('2026-12-20') } })
    await sync()
    expect(await sync()).toBe('current')
    await prisma.event.update({ where: { id }, data: { date: new Date('2026-11-20') } })
    expect(await sync(false)).toBe('started')
    await prisma.event.deleteMany({ where: { userId } })
    expect(await sync(false)).toBe('started')
    expect(await sync()).toBe('current')
  })

  it('does not renew the runs that did not note their races yet (CW-1451)', async () => {
    await sync()
    const { id, metadata } = await prisma.auditLog.findFirstOrThrow({ where: { userId } })
    const { races: _races, ...older } = metadata as any
    await prisma.auditLog.update({ where: { id }, data: { metadata: older } })
    await prisma.event.create({ data: { userId, title: 'Race', date: new Date('2026-11-15') } })
    expect(await sync()).toBe('current')
  })

  it('does not pay for what does not change the advice', async () => {
    await sync()
    await prisma.wellness.update({
      ...day,
      data: { steps: 9000, activeCaloriesBurned: 700, weight: 71, sleepHours: 7.52, ctl: 51 }
    })
    await prisma.workout.updateMany({ where: { userId }, data: { tss: 30.4, ctl: 51 } })
    await prisma.nutrition.create({ data: { userId, date: today, carbs: 25 } })
    expect(await sync()).toBe('current')
  })

  it('renews it when the athlete corrects a score on a day that Garmin measured', async () => {
    const garmin = { source: 'garmin', changes: 'created' }
    await prisma.wellness.update({ ...day, data: { history: [garmin] } })
    await sync()
    const corrected = { source: 'manual_edit', changes: { recoveryScore: { old: 70, new: 10 } } }
    await prisma.wellness.update({
      ...day,
      data: { recoveryScore: 10, history: [garmin, corrected] }
    })
    expect(await sync()).toBe('started')
  })

  it('renews it for an illness in the recovery log', async () => {
    await sync()
    await prisma.athleteJourneyEvent.create({
      data: {
        userId,
        timestamp: new Date('2026-11-09T07:00:00Z'),
        eventType: 'WELLNESS_CHECK',
        category: 'FATIGUE',
        severity: 9
      }
    })
    expect(await sync()).toBe('started')
    expect(await sync()).toBe('current')
  })

  it('renews it for an event that is logged late, as far back as the advice reads them', async () => {
    await sync()
    await prisma.wellness.create({
      data: { userId, date: new Date('2026-10-31T00:00:00Z'), tags: 'Sick' }
    })
    expect(await sync()).toBe('started')
    const logged = (timestamp: string) =>
      prisma.athleteJourneyEvent.create({
        data: {
          userId,
          timestamp: new Date(timestamp),
          eventType: 'SYMPTOM',
          category: 'FATIGUE',
          severity: 7
        }
      })
    await logged('2026-10-31T12:00:00Z')
    expect(await sync()).toBe('started')
    await prisma.calendarNote.create({
      data: {
        userId,
        title: 'Flu',
        category: 'SICK',
        source: 'manual',
        externalId: 'flu',
        startDate: new Date('2026-10-29T00:00:00Z'),
        endDate: new Date('2026-10-30T00:00:00Z')
      }
    })
    expect(await sync()).toBe('started')

    // Older than the 14 days of the advice
    await logged('2026-10-25T12:00:00Z')
    expect(await sync()).not.toBe('started')
  })

  describe('calendar notes', () => {
    const note = (id: string, startDate: string, data: object = {}) =>
      prisma.calendarNote.create({
        data: {
          id,
          userId,
          title: 'Flu',
          category: 'SICK',
          source: 'intervals',
          externalId: id,
          startDate: new Date(startDate),
          ...data
        }
      })

    it('ignores a change of one that ended before the days of the advice', async () => {
      await note('one-day', '2026-08-01')
      // Intervals.icu stores the day after the last one
      await note('ended', '2026-10-20', {
        endDate: new Date('2026-10-26'),
        rawJson: { end_date_local: '2026-10-26T00:00:00' }
      })
      await sync()
      await prisma.calendarNote.updateMany({ where: { userId }, data: { title: 'Cold' } })
      expect(await sync()).toBe('current')
      await note('recent', '2026-10-26')
      expect(await sync()).toBe('started')
    })

    it('keeps the fingerprint of the release before for recent ones', async () => {
      await note('one-day', '2026-11-05')
      await note('range', '2026-10-20', { endDate: new Date('2026-11-02') })
      // Written by that release for the same data.
      const { inputs, health } = await recommendationInputs(userId, today)
      expect([inputs, health]).toEqual([
        'd51f5d7a1cf89e9e853a8fa53b7c009e4e43f85a6e917a30e8d9d4f6294f800e',
        '0eb815266fce46921595728b99b0f7cf27785c6b839c4aa6efca7c2ce50de21e'
      ])
    })
  })

  it('renews it for a logged illness and for another availability today (CW-1455)', async () => {
    await sync()
    await prisma.wellness.update({ ...day, data: { tags: 'Sick' } })
    expect(await sync()).toBe('started')
    expect(await sync()).toBe('current')

    // 2026-11-09 is a Monday
    const availability = () =>
      prisma.trainingAvailability.create({
        data: {
          userId,
          dayOfWeek: 1,
          evening: true,
          slots: [{ id: randomUUID(), startTime: '18:00', duration: 60 }]
        }
      })
    await availability()
    expect(await sync()).toBe('started')

    // Entering the same schedule again writes a new row, with a new id for the slot
    await prisma.trainingAvailability.deleteMany({ where: { userId } })
    await availability()
    expect(await sync()).toBe('current')
  })

  it('ignores food when no workout is left today', async () => {
    await prisma.plannedWorkout.deleteMany({ where: { userId } })
    await sync()
    await prisma.nutrition.create({ data: { userId, date: today, carbs: 200 } })
    expect(await sync()).toBe('current')
  })

  it('ignores the scores that Garmin lowers during the day', async () => {
    const history = [{ source: 'garmin', changes: 'created' }]
    await prisma.wellness.update({ ...day, data: { history } })
    await sync()
    await prisma.wellness.update({ ...day, data: { recoveryScore: 35, readiness: 20 } })
    expect(await sync()).toBe('current')
  })

  it('makes up for a run that failed or was lost', async () => {
    expect(await start(true)).toBe('started')
    expect(await sync(false)).toBe('started')
    expect(await sync()).toBe('current')
    expect(new Set(jobIds()).size).toBe(2)
  })

  it('renews at most three times a day, also when the runs fail', async () => {
    const renewals: string[] = []
    for (const hrv of [40, 50, 60, 70, 80]) {
      await setHrv(hrv)
      renewals.push(await start(true))
    }
    expect(renewals).toEqual(['started', 'started', 'started', 'started', 'limit-reached'])
    expect(vi.mocked(dispatchTask).mock.calls.map(([, payload]) => payload.isRenewal)).toEqual([
      false,
      true,
      true,
      true
    ])

    vi.setSystemTime(new Date('2026-11-10T06:00:00Z'))
    expect(await sync()).toBe('started')
  })

  it('counts neither manual requests nor the run of the daily email', async () => {
    await prisma.auditLog.create({
      data: {
        userId,
        action: 'AUTO_ANALYZE_READINESS',
        metadata: { day: '2026-11-09', source: 'daily-recommendation-email', inputs: 'old' }
      }
    })
    for (const hrv of [40, 50, 60]) {
      await setHrv(hrv)
      await ask()
      await setHrv(hrv + 5)
      expect(await sync()).toBe('started')
    }
    await setHrv(90)
    expect(await sync()).toBe('limit-reached')
  })

  it('keeps the advice that the athlete asked for until there is new data', async () => {
    await sync()
    await setHrv(45)
    await ask()
    await advise()
    expect(await sync()).toBe('current')
    await setHrv(55)
    expect(await sync()).toBe('started')
  })

  it('does not take the accepted advice for new data', async () => {
    await start(true)
    const accepted = await advise({ userAccepted: true })
    await prisma.plannedWorkout.updateMany({
      where: { userId },
      data: { title: 'Easy ride', type: 'Ride', durationSec: 2700, tss: 25 }
    })
    expect(await sync()).toBe('current')

    await prisma.activityRecommendation.update({
      where: { id: accepted.id },
      data: { userAccepted: false }
    })
    expect(await sync()).toBe('started')
  })

  it('does not lose the reported stress to a scale that adds a weight', async () => {
    const history = [{ source: 'intervals', changes: 'created' }]
    await prisma.wellness.update({
      ...day,
      data: { stress: 7, rawJson: { stress: 3 }, lastSource: 'intervals', history }
    })
    await sync()
    await prisma.wellness.update({ ...day, data: { weight: 71, lastSource: 'withings' } })
    expect(await sync()).toBe('current')

    // What the athlete enters here counts.
    const entry = { source: 'manual', changes: { stress: { old: 7, new: 9 } } }
    await prisma.wellness.update({
      ...day,
      data: { stress: 9, lastSource: 'manual', history: [...history, entry] }
    })
    expect(await sync()).toBe('started')
  })
})

describe('data that changes around a run (CW-1503)', () => {
  const lastRun = () => vi.mocked(dispatchTask).mock.lastCall![1].run as AutomaticRun
  /** The last started job, from reading the data until its advice is saved. */
  const work = async (meanwhile: () => Promise<unknown> = async () => {}) => {
    vi.setSystemTime(Date.now() + 60_000)
    const run = lastRun()
    await noteRunInputs(userId, run)
    await meanwhile()
    vi.setSystemTime(Date.now() + 60_000)
    await advise()
    return renewIfChangedDuringRun(userId, run, '2026-11-09')
  }

  it('leaves one entry for a run, whoever writes it first', async () => {
    vi.mocked(dispatchTask).mockImplementationOnce(async (_task, { run }) => {
      await noteRunInputs(userId, run)
      return { id: 'job' }
    })
    await start(true)
    await noteRunInputs(userId, lastRun())
    const entries = await prisma.auditLog.findMany({ where: { userId } })
    expect(entries.map(({ id }) => id)).toEqual([lastRun().id])
  })

  it('needs no renewal for what changed before the run read its data', async () => {
    await start(true)
    await setHrv(45)
    expect(await work()).toBe(false)
    expect(await sync()).toBe('current')
    expect(dispatchTask).toHaveBeenCalledTimes(1)
  })

  it('renews once for what changed while it worked', async () => {
    await start(true)
    expect(await work(() => setHrv(45))).toBe(true)
    expect(vi.mocked(dispatchTask).mock.lastCall![1]).toMatchObject({
      isRenewal: true,
      source: 'AUTOMATIC',
      emailForDay: '2026-11-09'
    })
    expect(await work()).toBe(false)
    expect(dispatchTask).toHaveBeenCalledTimes(2)
  })

  it('stops at the daily limit when the data changes during every run', async () => {
    await start(true)
    const renewals: boolean[] = []
    for (const hrv of [40, 50, 60, 70, 80]) renewals.push(await work(() => setHrv(hrv)))
    expect(renewals).toEqual([true, true, true, false, false])
    expect(await start(true)).toBe('limit-reached')
  })

  it('starts none that the allowance would stop, so that this advice is announced', async () => {
    await start(true)
    await prisma.llmUsage.createMany({
      data: [1, 2].map(() => ({
        userId,
        provider: 'gemini',
        model: 'flash',
        operation: 'activity_recommendation',
        success: true,
        counted: true
      }))
    })
    expect(await work(() => setHrv(45))).toBe(false)
    expect(dispatchTask).toHaveBeenCalledTimes(1)
  })

  it('dates its advice before what the athlete asks for while it works', async () => {
    await start(true)
    const run = lastRun()
    const readAt = await noteRunInputs(userId, run)
    const entry = await prisma.auditLog.findUniqueOrThrow({ where: { id: run.id } })
    expect(readAt!.getTime()).toBeGreaterThanOrEqual(entry.createdAt.getTime())

    const asked = await advise()
    await prisma.activityRecommendation.update({
      where: { id: asked.id },
      data: { createdAt: new Date(readAt!.getTime() + 1000) }
    })
    vi.setSystemTime(readAt!.getTime() + 60_000)
    await activityRecommendationRepository.create({
      id: run.id,
      createdAt: readAt,
      user: { connect: { id: userId } },
      date: today,
      recommendation: 'rest',
      confidence: 1,
      reasoning: 'Automatic',
      status: 'COMPLETED'
    })
    expect((await activityRecommendationRepository.findToday(userId, today))?.id).toBe(asked.id)

    // Whether finished or still on its way, the newer one is the news.
    expect(await renewIfChangedDuringRun(userId, run)).toBe(true)
    const setStatus = (status: string) =>
      prisma.activityRecommendation.update({ where: { id: asked.id }, data: { status } })
    await setStatus('PROCESSING')
    expect(await renewIfChangedDuringRun(userId, run)).toBe(true)
    await setStatus('FAILED')
    expect(await renewIfChangedDuringRun(userId, run)).toBe(false)
    expect(dispatchTask).toHaveBeenCalledTimes(1)
  })

  it('leaves it to the advice that the athlete asked for meanwhile', async () => {
    await start(true)
    expect(
      await work(async () => {
        await setHrv(45)
        await ask()
        await setHrv(50)
      })
    ).toBe(false)
  })
})

describe('what the athlete accepted (CW-1353)', () => {
  const plan = (data: object) => prisma.plannedWorkout.updateMany({ where: { userId }, data })

  /** Stores advice for today's session, or without one for a new session, and accepts it. */
  const accept = async (modifications: object = {}) => {
    const planned = await prisma.plannedWorkout.findFirst({ where: { userId, date: today } })
    const { id } = await prisma.activityRecommendation.create({
      data: {
        userId,
        date: today,
        recommendation: 'modify',
        confidence: 1,
        reasoning: 'Tired',
        status: 'COMPLETED',
        plannedWorkoutId: planned?.id,
        analysisJson: {
          suggested_modifications: {
            new_title: 'Easy ride',
            new_type: 'Ride',
            new_duration_min: 45,
            new_tss: 25,
            description: 'Easy',
            ...modifications
          },
          guardrails: {
            targetPlannedWorkout: planned && {
              id: planned.id,
              updatedAt: planned.updatedAt.toISOString()
            }
          }
        }
      }
    })
    expect(await acceptActivityRecommendation(userId, id)).toMatchObject({ success: true })
    return id
  }
  /** The accepted session after its steps were generated and Intervals.icu returned it. */
  const returned = {
    title: 'Easy ride ',
    description: '- 45m 55%',
    startTime: '06:00',
    durationSec: 2880,
    tss: 33,
    workIntensity: 0.55
  }

  it('is no new data, also when Intervals.icu returns it slightly changed', async () => {
    await start(true)
    await accept()
    expect(await sync()).toBe('current')
    await plan(returned)
    expect(await sync()).toBe('current')
  })

  it('is no new data for a later run either', async () => {
    await start(true)
    await accept()
    await setHrv(45)
    expect(await sync()).toBe('started')
    await plan(returned)
    expect(await sync()).toBe('current')
  })

  it('is no new data while a sync still brings the old session', async () => {
    await start(true)
    await accept()
    await plan({ title: 'Intervals', type: 'Ride' })
    expect(await sync()).toBe('current')
  })

  it('is no new data when it is a rest day, which Intervals.icu does not know', async () => {
    await start(true)
    await accept({ new_type: 'Rest', new_title: undefined })
    await plan({ type: 'Other', durationSec: 3600, tss: 50 })
    expect(await sync()).toBe('current')
  })

  it('is no new data when it adds a session after a meal', async () => {
    await prisma.plannedWorkout.deleteMany({ where: { userId } })
    await prisma.nutrition.create({ data: { userId, date: today, carbs: 200 } })
    await start(true)
    await accept()
    expect(await sync()).toBe('current')
  })

  it.each<[string, () => Promise<unknown>]>([
    ['another session in its place', () => plan({ title: 'VO2max', durationSec: 5400, tss: 95 })],
    ['a much longer session', () => plan({ durationSec: 7200 })],
    ['its removal', () => prisma.plannedWorkout.deleteMany({ where: { userId } })],
    [
      'another session tomorrow',
      () =>
        prisma.plannedWorkout.create({
          data: { userId, externalId: 'next', date: new Date('2026-11-10'), title: 'Long ride' }
        })
    ],
    [
      'a meal before it',
      () => prisma.nutrition.create({ data: { userId, date: today, carbs: 90 } })
    ]
  ])('does not hide %s', async (_name, change) => {
    await start(true)
    await accept()
    await change()
    expect(await sync()).toBe('started')
    expect(await sync()).toBe('current')
  })
})

describe('runs and days (CW-1353)', () => {
  it('counts the job that two syncs started together once', async () => {
    await startTwice()
    await advise()
    for (const hrv of [40, 50, 60]) {
      await setHrv(hrv)
      expect(await startTwice()).toEqual(['started', 'started'])
      await advise()
    }
    expect(new Set(jobIds()).size).toBe(4)
    await setHrv(70)
    expect(await sync()).toBe('limit-reached')
  })

  it("renews it for a workout that moves to today in the athlete's timezone", async () => {
    const timezone = 'America/Los_Angeles'
    vi.setSystemTime(new Date('2026-11-09T18:00:00Z'))
    await prisma.user.update({ where: { id: userId }, data: { timezone } })
    const move = (date: string) =>
      prisma.workout.updateMany({ where: { userId }, data: { date: new Date(date) } })
    const syncThere = async () => {
      vi.setSystemTime(Date.now() + 60_000)
      const renewal = await renewRecommendationAfterSync(userId, timezone, true)
      if (renewal === 'started') await advise()
      return renewal
    }

    await move('2026-11-09T07:30:00Z')
    expect(await syncThere()).toBe('started')
    await move('2026-11-09T08:30:00Z')
    expect(await syncThere()).toBe('started')
    // Another day only in UTC
    await move('2026-11-10T00:30:00Z')
    expect(await syncThere()).toBe('current')
  })

  describe('stored by the release before', () => {
    // Written by that release for the data below.
    const inputs =
      '4463fa8f14d5c428ae147dbbce9f031c9dfbb07bea596fb5bddbc66472a707dc:d3a6db9fab84a4f4d4f2e7001ca4348c53839a52b2cae09b33dc109cd987fddf'
    const store = async () => {
      await prisma.user.update({ where: { id: userId }, data: { timezone: 'Asia/Tokyo' } })
      await prisma.workout.updateMany({
        where: { userId },
        data: { date: new Date('2026-11-08T20:00:00Z') }
      })
      await prisma.plannedWorkout.deleteMany({ where: { userId } })
      await prisma.plannedWorkout.create({
        data: { id: 'renewal-plan', userId, externalId: 'plan', date: today, title: 'Intervals' }
      })
      await prisma.auditLog.create({
        data: {
          userId,
          action: 'AUTO_ANALYZE_READINESS',
          metadata: { day: '2026-11-09', source: 'ingest-all', inputs }
        }
      })
    }

    it('is not renewed without new data', async () => {
      await store()
      await advise()
      expect(await sync()).toBe('current')
      await setHrv(45)
      expect(await sync()).toBe('started')
    })

    it('is not renewed for the advice accepted then', async () => {
      await store()
      await advise({ userAccepted: true })
      await prisma.plannedWorkout.updateMany({ where: { userId }, data: { title: 'Easy ride' } })
      expect(await sync()).toBe('current')
    })

    it('still notices a changed plan', async () => {
      await store()
      await advise()
      await prisma.plannedWorkout.updateMany({ where: { userId }, data: { title: 'VO2max' } })
      expect(await sync()).toBe('started')
    })
  })
})

describe('advice that the athlete still sees or accepts', () => {
  const isObsolete = async () => {
    const { isObsolete } = await findTodaysRecommendationRun(userId, today)
    // The pages ask for it with fewer reads.
    expect(await isTodaysAdviceObsolete(userId, today)).toBe(isObsolete)
    return isObsolete
  }
  const planned = () => prisma.plannedWorkout.findFirstOrThrow({ where: { userId } })
  const plan = (data: object) => prisma.plannedWorkout.updateMany({ where: { userId }, data })
  /** Advice on the session of today, made from the data as it is now. */
  const adviseOn = async (recommendation: string, new_type?: string, data: object = {}) => {
    await ask()
    const target = await planned().catch(() => null)
    vi.setSystemTime(Date.now() + 60_000)
    return prisma.activityRecommendation.create({
      data: {
        userId,
        date: today,
        recommendation,
        confidence: 1,
        reasoning: 'Because',
        status: 'COMPLETED',
        plannedWorkoutId: target?.id,
        analysisJson: {
          ...(new_type && { suggested_modifications: { new_type, new_duration_min: 45 } }),
          guardrails: {
            targetPlannedWorkout: target && {
              id: target.id,
              updatedAt: target.updatedAt.toISOString()
            }
          }
        },
        ...data
      }
    })
  }
  const train = (data: object = {}) =>
    prisma.workout.create({
      data: {
        userId,
        externalId: randomUUID(),
        source: 'manual',
        date: new Date('2026-11-09T09:30:00Z'),
        title: 'Run',
        type: 'Run',
        durationSec: 3600,
        tss: 60,
        ...data
      }
    })
  const skip = () => plan({ completionStatus: 'SKIPPED' })
  const move = () => plan({ date: new Date('2026-11-10') })
  const finish = () => plan({ completed: true })

  it.each<[string, string | undefined, string, () => Promise<unknown>, boolean]>([
    ['proceed', undefined, 'followed', finish, false],
    ['proceed', undefined, 'skipped', skip, true],
    ['proceed', undefined, 'moved', move, true],
    ['modify', 'Ride', 'done as it was', finish, true],
    ['rest', 'Rest', 'followed by skipping', skip, false],
    ['rest', 'Rest', 'followed by moving', move, false],
    ['rest', 'Rest', 'ignored', finish, true]
  ])('%s %s that was %s', async (recommendation, type, _name, change, expected) => {
    await adviseOn(recommendation, type)
    expect(await isObsolete()).toBe(false)
    await change()
    expect(await isObsolete()).toBe(expected)
  })

  it('keeps accepted advice whose session is done', async () => {
    const { id } = await adviseOn('modify', 'Run')
    expect(await acceptActivityRecommendation(userId, id)).toMatchObject({ success: true })
    await finish()
    expect(await isObsolete()).toBe(false)
  })

  it('refuses a suggested run after another one, but not after a short walk', async () => {
    await prisma.plannedWorkout.deleteMany({ where: { userId } })
    const { id } = await adviseOn('modify', 'Run')
    await train({ type: 'Walk', durationSec: 1500, tss: 8 })
    expect(await isObsolete()).toBe(false)

    await train()
    expect(await isObsolete()).toBe(true)
    // It is no reason to pay for another one.
    expect((await findTodaysRecommendationRun(userId, today)).isMisleading).toBe(false)
    expect(await acceptActivityRecommendation(userId, id)).toMatchObject({
      code: 'conflict',
      error: expect.stringContaining('Get new advice')
    })
    expect(await prisma.plannedWorkout.count({ where: { userId } })).toBe(0)
  })

  it('keeps it after a commute that is little next to the proposed session', async () => {
    await adviseOn('modify', 'Ride', {
      analysisJson: { suggested_modifications: { new_type: 'Ride', new_tss: 60 } }
    })
    await train({ type: 'Ride', title: 'Commute', durationSec: 1500, tss: 20 })
    expect(await isObsolete()).toBe(false)
    await train({ type: 'Ride', title: 'Commute', durationSec: 1500, tss: 20 })
    expect(await isObsolete()).toBe(true)
  })

  it.each([
    [50 * 60, 40, false],
    [120 * 60, 90, true]
  ])('keeps a change that was followed without accepting it (%i s)', async (sec, tss, expected) => {
    await adviseOn('reduce_intensity', 'Ride')
    // Synced first, matched with the plan later
    const { id } = await train({ type: 'Ride', durationSec: sec, tss })
    await prisma.workout.update({
      where: { id },
      data: { plannedWorkoutId: (await planned()).id }
    })
    expect(await isObsolete()).toBe(expected)
  })

  it('refuses it while newer advice is on its way', async () => {
    const { id } = await adviseOn('modify', 'Run')
    vi.setSystemTime(Date.now() + 1000)
    await activityRecommendationRepository.createProcessingPlaceholder(userId, today)
    expect(await acceptActivityRecommendation(userId, id)).toMatchObject({ code: 'conflict' })
  })

  it('notices another expected time of a race, but not the races of older runs', async () => {
    const race = await prisma.event.create({
      data: { userId, title: 'Gran Fondo', date: new Date('2026-11-10'), expectedDuration: 1 }
    })
    await start(true)
    await advise()
    expect(await sync()).toBe('current')
    await prisma.event.update({ where: { id: race.id }, data: { expectedDuration: 4 } })
    expect(await isObsolete()).toBe(true)

    const [entry] = await prisma.auditLog.findMany({ where: { userId } })
    const { raceForecasts: _new, ...older } = entry!.metadata as any
    await prisma.auditLog.update({ where: { id: entry!.id }, data: { metadata: older } })
    expect(await isObsolete()).toBe(false)
  })

  it('notices what is written about an illness, but not on other days', async () => {
    await prisma.wellness.create({
      data: { userId, date: new Date('2026-11-08'), tags: 'Sick', comments: 'Feeling better' }
    })
    await start(true)
    await advise()
    await prisma.wellness.update({ ...day, data: { comments: 'Nice weather' } })
    await prisma.wellness.updateMany({
      where: { userId, tags: 'Sick' },
      data: { comments: ' Feeling  better ' }
    })
    expect(await sync()).toBe('current')
    await prisma.wellness.updateMany({
      where: { userId, tags: 'Sick' },
      data: { comments: 'Fever returned' }
    })
    expect(await isObsolete()).toBe(true)
    expect(await sync()).toBe('started')
  })

  it('takes dismissed advice for a result', async () => {
    await start(true)
    const { id } = await advise()
    expect(await dismissRecommendation(userId, id, 'activity')).toMatchObject({ success: true })
    expect(await dismissRecommendation(userId, id, 'activity')).toMatchObject({ success: true })
    expect(await sync()).toBe('current')
  })

  it('keeps accepted advice accepted', async () => {
    const { id } = await adviseOn('modify', 'Run')
    await acceptActivityRecommendation(userId, id)
    expect(await dismissRecommendation(userId, id, 'activity')).toMatchObject({
      error: expect.stringContaining('already accepted')
    })
    expect(await activityRecommendationRepository.findById(id, userId)).toMatchObject({
      status: 'COMPLETED',
      userAccepted: true
    })
  })
})

describe('what the athlete asks for next to automatic runs', () => {
  const allowAutomatic = () =>
    prisma.user.update({ where: { id: userId }, data: { aiAutoAnalyzeReadiness: true } })
  const flu = () =>
    prisma.calendarNote.create({
      data: { userId, title: 'Flu', category: 'SICK', externalId: 'flu', startDate: today }
    })
  /** A manual run, from the request until its advice is saved. */
  const askAndWork = async (meanwhile: () => Promise<unknown>) => {
    vi.setSystemTime(Date.now() + 60_000)
    const id = randomUUID()
    await logManualRecommendation(userId, today, id)
    await activityRecommendationRepository.createProcessingPlaceholder(userId, today, id)
    // It waited in the queue, so this is no news for it.
    await setHrv(Math.round(Date.now() / 60_000) % 50)
    expect(await noteManualRunInputs(userId, id, today)).toBe(true)
    await meanwhile()
    vi.setSystemTime(Date.now() + 60_000)
    await activityRecommendationRepository.update(id, userId, {
      status: 'COMPLETED',
      recommendation: 'proceed'
    })
    return followUpManualRun(userId, id, today, 'Harder please')
  }

  it('replaces manual advice once after an illness, with what the athlete said', async () => {
    await allowAutomatic()
    expect(await askAndWork(flu)).toBe(true)
    const [, payload] = vi.mocked(dispatchTask).mock.lastCall!
    expect(payload).toMatchObject({
      source: 'AUTOMATIC',
      isRenewal: true,
      userFeedback: 'Harder please',
      run: { source: FOLLOW_UP_SOURCE }
    })

    vi.setSystemTime(Date.now() + 60_000)
    await noteRunInputs(userId, payload.run)
    await prisma.calendarNote.deleteMany({ where: { userId } })
    vi.setSystemTime(Date.now() + 60_000)
    await advise()
    expect(await renewIfChangedDuringRun(userId, payload.run)).toBe(false)
    expect(dispatchTask).toHaveBeenCalledTimes(1)
  })

  it('does not replace it for a small change or without automatic advice', async () => {
    expect(await askAndWork(flu)).toBe(false)
    await allowAutomatic()
    expect(await askAndWork(() => setHrv(55))).toBe(false)
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it('stops a run that waited while the athlete got advice', async () => {
    await start(true)
    const run = vi.mocked(dispatchTask).mock.lastCall![1].run as AutomaticRun
    expect(await isOvertakenInQueue(userId, run)).toBe(false)
    vi.setSystemTime(Date.now() + 5 * 60_000)
    const { id } = await activityRecommendationRepository.createProcessingPlaceholder(userId, today)
    expect(await isOvertakenInQueue(userId, run)).toBe(true)
    await activityRecommendationRepository.failUnfinished(id, userId)
    expect(await isOvertakenInQueue(userId, run)).toBe(false)
  })

  it('starts the stopped run again when the request of the athlete fails', async () => {
    await start(true)
    const run = vi.mocked(dispatchTask).mock.lastCall![1].run as AutomaticRun
    const request = async () => {
      vi.setSystemTime(Date.now() + 60_000)
      const id = randomUUID()
      await logManualRecommendation(userId, today, id)
      await activityRecommendationRepository.createProcessingPlaceholder(userId, today, id)
      return id
    }
    const first = await request()
    const purpose = { isRenewal: false, emailForDay: '2026-11-09' }
    expect(await isOvertakenInQueue(userId, run, purpose)).toBe(true)

    await activityRecommendationRepository.failUnfinished(first, userId)
    expect(await resumeOvertakenRun(userId, first, today)).toBe(true)
    expect(dispatchTask).toHaveBeenCalledTimes(2)
    const [, payload] = vi.mocked(dispatchTask).mock.lastCall!
    expect(payload).toMatchObject({ ...purpose, run: { source: run.source } })
    expect(await isOvertakenInQueue(userId, payload.run)).toBe(false)

    // One that had nothing to overtake costs nothing more.
    const second = await request()
    await activityRecommendationRepository.failUnfinished(second, userId)
    expect(await resumeOvertakenRun(userId, second, today)).toBe(false)
    expect(dispatchTask).toHaveBeenCalledTimes(2)
  })
})
