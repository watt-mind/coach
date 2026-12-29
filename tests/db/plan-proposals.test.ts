import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recordConnection } from '../../server/utils/activity-source-status'
import { prisma } from '../../server/utils/db'
import * as fueling from '../../server/utils/nutrition/refresh-stored-fueling'
import { answerPlanProposal, getCurrentPlanProposal } from '../../server/utils/plan-proposals'
import { updatePlannedWorkoutForUser } from '../../server/utils/planned-workout-service'
import { plannedWorkoutRepository } from '../../server/utils/repositories/plannedWorkoutRepository'
import { planProposalsCron } from '../../trigger/plan-proposals'

vi.mock('../../trigger/init', () => ({}))
vi.mock('@trigger.dev/sdk/v3', async (original) => ({
  ...(await original<object>()),
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
  task: (definition: any) => definition
}))
vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))

const prefix = 'plan-proposal-'
// A Wednesday, 09:15 in Budapest
const NOW = '2026-06-10T07:15:00Z'
const day = (date: string) => new Date(`${date}T00:00:00Z`)
const steps = {
  steps: [
    { type: 'Warmup', durationSeconds: 1200, power: { value: 0.6 } },
    { type: 'Active', durationSeconds: 4200, power: { value: 0.9 } }
  ]
}

async function athlete(
  name: string,
  { user = {}, plan = {} }: { user?: object; plan?: object } = {}
) {
  const id = prefix + name
  await prisma.user.create({
    data: {
      id,
      email: `${id}@example.test`,
      timezone: 'Europe/Budapest',
      nutritionTrackingEnabled: false,
      lastLoginAt: new Date('2026-06-09T10:00:00Z'),
      ...user
    }
  })
  await prisma.trainingPlan.create({
    data: {
      userId: id,
      ...plan,
      blocks: {
        create: {
          order: 1,
          name: 'Build',
          type: 'BUILD',
          primaryFocus: 'THRESHOLD',
          startDate: day('2026-06-08'),
          durationWeeks: 1,
          weeks: {
            create: {
              weekNumber: 1,
              startDate: day('2026-06-08'),
              endDate: day('2026-06-14'),
              volumeTargetMinutes: 300,
              tssTarget: 300
            }
          }
        }
      }
    }
  })
  // It can stand in for a ride planned a day before or after it.
  await workout(id, '2026-06-05')
  return id
}

/** A workout at noon, by default an easy one. */
const workout = (userId: string, date: string, data: object = {}) =>
  prisma.workout.create({
    data: {
      userId,
      externalId: `${userId}-done-${date}`,
      source: 'manual',
      date: new Date(`${date}T10:00:00Z`),
      title: 'Ride',
      type: 'Ride',
      durationSec: 3600,
      tss: 40,
      ...data
    }
  })

async function planned(userId: string, date: string, data: object = {}) {
  const week = await prisma.trainingWeek.findFirstOrThrow({
    where: { block: { plan: { userId } } }
  })
  return prisma.plannedWorkout.create({
    data: {
      userId,
      externalId: `${userId}-${date}`,
      date: day(date),
      title: 'Threshold',
      type: 'Ride',
      durationSec: 5400,
      tss: 90,
      managedBy: 'COACH_WATTS',
      syncStatus: 'LOCAL_ONLY',
      structuredWorkout: steps,
      trainingWeekId: week.id,
      ...data
    }
  })
}
const sick = (userId: string) =>
  prisma.wellness.create({ data: { userId, date: day('2026-06-10'), tags: 'Sick' } })

const tick = (now = NOW) => {
  vi.setSystemTime(new Date(now))
  return (planProposalsCron as any).run()
}
/**
 * The clock stands still in these tests. Without a step, a suggestion that replaces another one is
 * created in the same millisecond, and which of the two counts as the latest is left to chance.
 */
const later = () => vi.setSystemTime(Date.now() + 1000)
const current = (userId: string) => {
  later()
  return getCurrentPlanProposal(userId, 'Europe/Budapest')
}
const answer = async (userId: string, choice: 'accept' | 'dismiss' | 'undo') => {
  later()
  return answerPlanProposal(
    userId,
    'Europe/Budapest',
    (
      await prisma.planProposal.findFirstOrThrow({
        where: { userId },
        orderBy: { createdAt: 'desc' }
      })
    ).id,
    choice
  )
}
/** What an acceptance noted about its changes; an older version noted nothing. */
const markMade = async (userId: string, isMade: (boolean | undefined)[]) => {
  const { id, changes } = await prisma.planProposal.findFirstOrThrow({ where: { userId } })
  await prisma.planProposal.update({
    where: { id },
    data: { changes: (changes as object[]).map((change, i) => ({ ...change, isMade: isMade[i] })) }
  })
}
const workouts = (userId: string) =>
  prisma.plannedWorkout.findMany({
    where: { userId },
    orderBy: { externalId: 'asc' },
    select: {
      date: true,
      durationSec: true,
      tss: true,
      completionStatus: true,
      structuredWorkout: true,
      managedBy: true
    }
  })
const clean = () => prisma.user.deleteMany({ where: { id: { startsWith: prefix } } })

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) })
  await clean()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})
afterAll(async () => {
  await clean()
  await prisma.$disconnect()
})

describe('plan proposals (CW-1384)', () => {
  it('offers to move a missed session, moves it when accepted and back when undone', async () => {
    const userId = await athlete('missed')
    await planned(userId, '2026-06-09')
    await expect(tick()).resolves.toMatchObject({ created: 1, failed: 0 })

    expect(await current(userId)).toMatchObject({
      kind: 'MISSED',
      status: 'OPEN',
      changes: [{ action: 'MOVE', date: '2026-06-09', to: '2026-06-10' }]
    })
    expect((await workouts(userId))[0]!.date).toEqual(day('2026-06-09'))
    expect(await prisma.userNotification.count({ where: { userId } })).toBe(1)

    await answer(userId, 'accept')
    expect((await workouts(userId))[0]!.date).toEqual(day('2026-06-10'))
    expect(await current(userId)).toMatchObject({ status: 'ACCEPTED' })
    await expect(answer(userId, 'accept')).rejects.toMatchObject({ statusCode: 409 })

    await answer(userId, 'undo')
    expect((await workouts(userId))[0]!.date).toEqual(day('2026-06-09'))
    expect(await current(userId)).toBeNull()
  })

  it('covers the sessions that a replaced plan keeps until the next one starts (CW-1562)', async () => {
    const userId = await athlete('replaced', { plan: { status: 'ARCHIVED' } })
    await planned(userId, '2026-06-09')
    const next = (startDate: Date) =>
      prisma.trainingPlan.create({
        data: {
          userId,
          blocks: {
            create: {
              order: 1,
              name: 'Next',
              type: 'BASE',
              primaryFocus: 'AEROBIC_ENDURANCE',
              startDate,
              durationWeeks: 4
            }
          }
        }
      })
    const started = await next(day('2026-06-08'))
    await expect(tick()).resolves.toMatchObject({ created: 0, failed: 0 })

    // Starts tomorrow, so today is the last day for the missed session.
    await prisma.trainingPlan.delete({ where: { id: started.id } })
    await next(day('2026-06-11'))
    await expect(tick()).resolves.toMatchObject({ created: 1, failed: 0 })
    expect(await current(userId)).toMatchObject({
      kind: 'MISSED',
      changes: [{ action: 'MOVE', date: '2026-06-09', to: '2026-06-10' }]
    })
  })

  it('keeps a missed session clear of a hard one that was only marked as done', async () => {
    const userId = await athlete('done-by-hand')
    await planned(userId, '2026-06-09')
    await tick()
    expect(await current(userId)).toMatchObject({ changes: [{ to: '2026-06-10' }] })

    // Accepting checks again: today is taken now, and the day after is next to it.
    const done = { completed: true, completedManually: true, completionStatus: 'COMPLETED' }
    await planned(userId, '2026-06-10', { trainingWeekId: null, ...done })
    await expect(answer(userId, 'accept')).rejects.toMatchObject({ statusCode: 409 })
    expect((await workouts(userId))[0]!.date).toEqual(day('2026-06-09'))
    expect(await current(userId)).toBeNull()
  })

  it('does not ask for a catch-up on a day tagged as a holiday', async () => {
    const userId = await athlete('holiday-tag')
    await planned(userId, '2026-06-09')
    await prisma.wellness.create({ data: { userId, date: day('2026-06-10'), tags: 'holiday' } })
    await tick()
    expect(await current(userId)).toBeNull()
  })

  it.each([
    ['a day later', async (id: string, date: string) => workout(id, date, { tss: 80 }), false],
    ['as marked by hand', async () => undefined, false],
    ['not at all', async () => undefined, true]
  ])('eases the week only for sessions done %s', async (how, doNextDay, eases) => {
    const userId = await athlete('moved')
    await workout(userId, '2026-05-20', { tss: 800 })
    for (const [date, next] of [
      ['2026-06-04', '2026-06-05'],
      ['2026-06-06', '2026-06-07'],
      ['2026-06-08', '2026-06-09']
    ] as const) {
      const isDone = how === 'as marked by hand'
      await planned(userId, date, isDone ? { completed: true, completionStatus: 'COMPLETED' } : {})
      if (next === '2026-06-05')
        await prisma.workout.deleteMany({ where: { userId, date: new Date(`${next}T10:00:00Z`) } })
      await doNextDay(userId, next)
    }
    for (const date of ['2026-06-10', '2026-06-11', '2026-06-13']) {
      await planned(userId, date, { tss: 150 })
    }
    await tick()
    expect((await current(userId))?.kind === 'LOW_WEEK').toBe(eases)
  })

  it.each([
    ['a missed session', ['2026-06-09']],
    ['a low week', ['2026-06-07', '2026-06-08', '2026-06-09']]
  ])('offers nothing for %s while the source of activities fails', async (_name, missed) => {
    const userId = await athlete('failing')
    for (const date of missed) await planned(userId, date)
    if (missed.length > 1) {
      await planned(userId, '2026-06-11', { tss: 200 })
      await planned(userId, '2026-06-12', { tss: 200 })
    }
    const source = await prisma.integration.create({
      data: {
        userId,
        provider: 'garmin',
        accessToken: 'x',
        syncStatus: 'FAILED',
        lastSyncAt: day('2026-06-08')
      }
    })

    await tick()
    expect(await current(userId)).toBeNull()

    await prisma.integration.update({ where: { id: source.id }, data: { syncStatus: 'SUCCESS' } })
    await tick()
    expect(await current(userId)).not.toBeNull()
  })

  it.each([
    ['nothing after the first import of a new source failed', '2026-06-08T10:00:00.000Z', false],
    ['a change when that source was given up long ago', '2026-04-01T10:00:00.000Z', true],
    ['a change when nothing tells how old it is', null, true]
  ])('offers %s', async (_name, connectedAt, offers) => {
    const userId = await athlete('first-import')
    await planned(userId, '2026-06-09')
    await prisma.integration.create({
      data: { userId, provider: 'garmin', accessToken: 'x', settings: { ingestWellness: true } }
    })
    if (connectedAt) {
      vi.setSystemTime(new Date(connectedAt))
      await recordConnection(userId, 'garmin')
      vi.setSystemTime(new Date(NOW))
    }
    await prisma.integration.updateMany({ where: { userId }, data: { syncStatus: 'FAILED' } })

    await tick()
    expect((await current(userId)) !== null).toBe(offers)
    const { settings } = await prisma.integration.findFirstOrThrow({ where: { userId } })
    expect(settings).toMatchObject({ ingestWellness: true })
  })

  it('sends a push only to an app that can show the suggestion (CW-1400)', async () => {
    const userId = await athlete('push')
    await planned(userId, '2026-06-09')
    await prisma.mobilePushDevice.createMany({
      data: ['0.1.2', '0.1.3'].map((appVersion) => ({
        userId,
        token: `${userId}-${appVersion}`,
        platform: 'ios',
        appVersion
      }))
    })
    const send = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ data: [] }))
    await tick()
    expect(send).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(send.mock.calls[0]![1]!.body))).toMatchObject([
      { to: `${userId}-0.1.3`, data: { type: 'COACH_MESSAGE', path: '/today' } }
    ])
  })

  it('gives days off and shorter sessions when ill, and can restore all of it', async () => {
    const userId = await athlete('ill')
    await planned(userId, '2026-06-11')
    await planned(userId, '2026-06-13')
    await sick(userId)
    const before = await workouts(userId)

    await tick()
    await answer(userId, 'accept')
    expect(await workouts(userId)).toMatchObject([
      { completionStatus: 'SKIPPED' },
      { durationSec: 3300, tss: 55 }
    ])

    await answer(userId, 'undo')
    expect(await workouts(userId)).toEqual(before)
  })

  it('does not undo over a later change by the athlete', async () => {
    const userId = await athlete('edited')
    const workout = await planned(userId, '2026-06-09')
    await tick()
    await answer(userId, 'accept')
    await prisma.plannedWorkout.update({
      where: { id: workout.id },
      data: { date: day('2026-06-13') }
    })

    expect(await current(userId)).toBeNull()
    await expect(answer(userId, 'undo')).rejects.toMatchObject({ statusCode: 409 })
    expect((await workouts(userId))[0]!.date).toEqual(day('2026-06-13'))
  })

  it.each([
    ['a move over a new start time', '2026-06-09', { startTime: '18:30' }],
    ['shorter steps over other ones', '2026-06-13', { structureHash: 'other', tss: 61 }]
  ])('does not undo %s that arrives while it runs (CW-1493)', async (_name, date, edit) => {
    const userId = await athlete('edited-meanwhile')
    const session = await planned(userId, date, { startTime: '07:00' })
    if (date > '2026-06-10') await sick(userId)
    await tick()
    await answer(userId, 'accept')
    const accepted = (await workouts(userId))[0]!
    // The other device saves right after the undo has looked at the session
    const updateMany = prisma.planProposal.updateMany.bind(prisma.planProposal)
    vi.spyOn(prisma.planProposal, 'updateMany').mockImplementationOnce((async (args: any) => {
      await prisma.plannedWorkout.update({ where: { id: session.id }, data: edit })
      return updateMany(args)
    }) as any)

    await expect(answer(userId, 'undo')).rejects.toMatchObject({ statusCode: 409 })
    expect(
      await prisma.plannedWorkout.findUniqueOrThrow({ where: { id: session.id } })
    ).toMatchObject({ date: accepted.date, durationSec: accepted.durationSec, ...edit })
  })

  it('undoes the sessions that are still as accepted, not those done or edited since', async () => {
    const userId = await athlete('partly')
    const first = await planned(userId, '2026-06-13')
    const second = await planned(userId, '2026-06-14')
    await planned(userId, '2026-06-15')
    await sick(userId)
    await tick()
    await answer(userId, 'accept')
    await workout(userId, '2026-06-13', { plannedWorkoutId: first.id })
    // Other steps, the same duration
    const shortened = await prisma.plannedWorkout.findUniqueOrThrow({ where: { id: second.id } })
    await prisma.plannedWorkout.update({
      where: { id: second.id },
      data: { structureHash: 'other', durationSec: shortened.durationSec }
    })

    expect(await current(userId)).toMatchObject({ changes: [{ date: '2026-06-15' }] })
    await answer(userId, 'undo')
    expect((await workouts(userId)).map(({ durationSec }) => durationSec)).toEqual([
      3300, 3300, 5400
    ])
  })

  it.each([
    ['COACH_WATTS', {}],
    ['USER', { title: 'My own session' }],
    ['USER', { description: 'Easy on the hills' }],
    ['USER', { trainingWeekId: null }]
  ])('leaves the session as %s’s when undoing after the edit %j', async (managedBy, edit) => {
    for (const structuredWorkout of [steps, undefined]) {
      const userId = await athlete(`owner-${structuredWorkout ? 'steps' : 'plain'}`)
      const session = await planned(userId, '2026-06-13', { structuredWorkout })
      await sick(userId)
      await tick()
      await answer(userId, 'accept')
      await prisma.plannedWorkout.update({ where: { id: session.id }, data: edit })
      await answer(userId, 'undo')
      expect(await workouts(userId)).toMatchObject([{ durationSec: 5400, managedBy }])
    }
  })

  it('undoes a shorter session for which steps were generated since', async () => {
    const userId = await athlete('generated')
    const session = await planned(userId, '2026-06-13', { structuredWorkout: undefined })
    await sick(userId)
    await tick()
    await answer(userId, 'accept')
    const data = { structuredWorkout: steps, structureHash: 'new', tss: 51 }
    const edit = (lastStructureEditSource: string) =>
      prisma.plannedWorkout.update({
        where: { id: session.id },
        data: { ...data, lastStructureEditSource }
      })

    await edit('USER')
    expect(await current(userId)).toBeNull()
    await edit('AI')
    await answer(userId, 'undo')
    expect(await workouts(userId)).toMatchObject([
      { durationSec: 5400, tss: 90, managedBy: 'COACH_WATTS' }
    ])
  })

  it('does not undo over a load entered after steps were generated', async () => {
    const userId = await athlete('entered-load')
    const session = await planned(userId, '2026-06-13', { structuredWorkout: undefined })
    await sick(userId)
    await tick()
    await answer(userId, 'accept')
    await prisma.plannedWorkout.update({
      where: { id: session.id },
      data: {
        structuredWorkout: { ...steps, loadRating: { tss: 51 } },
        tss: 51,
        lastStructureEditSource: 'AI'
      }
    })
    expect(await current(userId)).not.toBeNull()
    await updatePlannedWorkoutForUser(userId, session.id, { tss: 80 }, { publishLocal: false })

    expect(await current(userId)).toBeNull()
    await expect(answer(userId, 'undo')).rejects.toMatchObject({ statusCode: 409 })
    expect(await workouts(userId)).toMatchObject([{ tss: 80, managedBy: 'USER' }])
  })

  it('does not undo over a load entered for a session without steps', async () => {
    const userId = await athlete('entered-load-no-steps')
    const session = await planned(userId, '2026-06-13', { type: 'Run' })
    const edit = (body: object) =>
      updatePlannedWorkoutForUser(userId, session.id, body, { publishLocal: false })
    // The steps of the run go, which counts as an edit by the AI
    await edit({ type: 'Ride' })
    expect(
      await prisma.plannedWorkout.findUniqueOrThrow({ where: { id: session.id } })
    ).toMatchObject({ structuredWorkout: null, lastStructureEditSource: 'AI' })
    await sick(userId)
    await tick()
    await answer(userId, 'accept')
    expect(await current(userId)).toMatchObject({ status: 'ACCEPTED' })
    await edit({ tss: 20 })

    expect(await current(userId)).toBeNull()
    await expect(answer(userId, 'undo')).rejects.toMatchObject({ statusCode: 409 })
    expect(await workouts(userId)).toMatchObject([{ tss: 20, durationSec: 3300 }])
  })

  it('offers a session anew once it is another one than was shown', async () => {
    const userId = await athlete('other-session')
    const session = await planned(userId, '2026-06-11')
    await sick(userId)
    await tick()
    const { id } = await prisma.planProposal.findFirstOrThrow({ where: { userId } })
    await prisma.plannedWorkout.update({
      where: { id: session.id },
      data: { type: 'Run', title: 'Long run' }
    })
    later()
    await expect(answerPlanProposal(userId, 'Europe/Budapest', id, 'accept')).rejects.toMatchObject(
      { statusCode: 409 }
    )
    expect(await workouts(userId)).toMatchObject([{ completionStatus: 'PENDING' }])

    expect(await current(userId)).toMatchObject({
      status: 'OPEN',
      changes: [{ action: 'SKIP', title: 'Long run', type: 'Run' }]
    })
    await answer(userId, 'accept')
    expect(await workouts(userId)).toMatchObject([{ completionStatus: 'SKIPPED' }])
  })

  it('offers a missed session anew under its new name', async () => {
    const userId = await athlete('renamed-missed')
    const session = await planned(userId, '2026-06-09')
    await tick()
    await prisma.plannedWorkout.update({ where: { id: session.id }, data: { title: 'Easy spin' } })

    expect(await current(userId)).toMatchObject({
      kind: 'MISSED',
      status: 'OPEN',
      changes: [{ action: 'MOVE', title: 'Easy spin' }]
    })
    await answer(userId, 'accept')
    expect((await workouts(userId))[0]!.date).toEqual(day('2026-06-10'))
  })

  it('does not undo steps edited while the other changes were made', async () => {
    const userId = await athlete('edited-while-accepting')
    const first = await planned(userId, '2026-06-13')
    const second = await planned(userId, '2026-06-14')
    await sick(userId)
    await tick()
    const update = plannedWorkoutRepository.update
    vi.spyOn(plannedWorkoutRepository, 'update').mockImplementation(async (id, ...args) => {
      if (id === second.id) {
        await prisma.plannedWorkout.update({
          where: { id: first.id },
          data: { structureHash: 'edited' }
        })
      }
      return update(id, ...args)
    })
    await answer(userId, 'accept')
    vi.restoreAllMocks()

    await answer(userId, 'undo')
    expect((await workouts(userId)).map(({ durationSec }) => durationSec)).toEqual([3300, 5400])
  })

  it('shortens no session whose steps were edited since they were noted for the undo', async () => {
    const userId = await athlete('edited-before-shortening')
    const session = await planned(userId, '2026-06-13')
    await sick(userId)
    await tick()
    const update = plannedWorkoutRepository.update
    vi.spyOn(plannedWorkoutRepository, 'update').mockImplementationOnce(async (id, ...args) => {
      await prisma.plannedWorkout.update({ where: { id }, data: { structureHash: 'edited' } })
      return update(id, ...args)
    })
    await expect(answer(userId, 'accept')).rejects.toMatchObject({ statusCode: 409 })
    expect(await workouts(userId)).toMatchObject([{ durationSec: 5400, managedBy: 'COACH_WATTS' }])
    expect(await prisma.plannedWorkout.count({ where: { id: session.id, tss: 90 } })).toBe(1)
  })

  it('finishes an undo that stopped midway when Undo is pressed again', async () => {
    const userId = await athlete('interrupted-undo')
    for (const date of ['2026-06-10', '2026-06-11', '2026-06-13', '2026-06-14']) {
      await planned(userId, date)
    }
    const before = await workouts(userId)
    await sick(userId)
    await tick()
    await answer(userId, 'accept')
    const { id: accepted, answeredAt } = await prisma.planProposal.findFirstOrThrow({
      where: { userId }
    })
    // As the server left it when it stopped after the first of the changes.
    await prisma.plannedWorkout.updateMany({
      where: { userId, date: day('2026-06-10') },
      data: { completionStatus: 'PENDING' }
    })
    await prisma.planProposal.update({ where: { id: accepted }, data: { status: 'UNDOING' } })

    // It may still be running.
    expect(await current(userId)).toBeNull()
    await expect(answer(userId, 'undo')).rejects.toMatchObject({ statusCode: 409 })

    vi.setSystemTime(Date.now() + 6 * 60 * 1000)
    const offered = await current(userId)
    expect(offered).toMatchObject({ id: accepted, status: 'ACCEPTED' })
    expect(offered!.changes.map(({ date }) => date).sort()).toEqual([
      '2026-06-11',
      '2026-06-13',
      '2026-06-14'
    ])
    const results = await Promise.allSettled([answer(userId, 'undo'), answer(userId, 'undo')])
    expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(await workouts(userId)).toEqual(before)
    const { status, answeredAt: undoneAt } = await prisma.planProposal.findUniqueOrThrow({
      where: { id: accepted }
    })
    expect(status).toBe('UNDONE')
    expect(undoneAt!.getTime()).toBeGreaterThan(answeredAt!.getTime())
  })

  it.each([
    ['Today opens', (userId: string) => current(userId)],
    ['the daily check runs', () => tick('2026-06-11T07:15:00Z')]
  ])('finishes an undo that stopped before it was sent, once %s (CW-1538)', async (_, open) => {
    const userId = await athlete('stopped-undo', { user: { nutritionTrackingEnabled: true } })
    await planned(userId, '2026-06-09')
    await tick()
    await answer(userId, 'accept')
    const accepted = await prisma.planProposal.findFirstOrThrow({ where: { userId } })
    const [move] = accepted.changes as any[]
    expect(move).toMatchObject({ action: 'MOVE', date: '2026-06-09' })
    // As the server left it when it stopped after it had moved the session back.
    await prisma.plannedWorkout.updateMany({ where: { userId }, data: { date: day(move.date) } })
    await prisma.planProposal.update({ where: { id: accepted.id }, data: { status: 'UNDOING' } })
    const status = async () =>
      (await prisma.planProposal.findUniqueOrThrow({ where: { id: accepted.id } })).status
    const refresh = vi.spyOn(fueling, 'refreshStoredFuelingPlans')
    const publish = vi.spyOn(plannedWorkoutRepository, 'update')

    expect(await current(userId)).toBeNull()
    expect(await status()).toBe('UNDOING')
    expect(refresh).not.toHaveBeenCalled()

    vi.setSystemTime(Date.now() + 6 * 60 * 1000)
    await open(userId)
    expect(await status()).toBe('UNDONE')
    expect(refresh).toHaveBeenCalledWith(userId, [day(move.date), day(move.to)], 'PlanProposal')
    expect(publish).toHaveBeenCalled()

    publish.mockClear()
    await current(userId)
    expect(publish).not.toHaveBeenCalled()
  })

  describe('a shorter session of an older version (CW-1538)', () => {
    /** `before` as it was stored then: without what an athlete can edit, or the result. */
    const acceptOld = async (name: string, data: object, keepsResult = true) => {
      const userId = await athlete(name)
      // The third day of an illness is only shortened
      await planned(userId, '2026-06-13', data)
      await sick(userId)
      await tick()
      await answer(userId, 'accept')
      const { id, before } = await prisma.planProposal.findFirstOrThrow({ where: { userId } })
      const [session] = before as any[]
      const { title, description, type, fuelingStrategy, startTime, trainingWeekId, ...old } =
        session
      if (!keepsResult) delete old.after
      await prisma.planProposal.update({ where: { id }, data: { before: [old] } })
      return userId
    }

    it.each([
      ['with steps', {}],
      ['without steps', { structuredWorkout: undefined }]
    ])('stays with the athlete when it is undone, %s', async (name, data) => {
      const userId = await acceptOld(`old-${name.replace(' ', '-')}`, data)
      await prisma.plannedWorkout.updateMany({ where: { userId }, data: { title: 'My ride' } })
      await answer(userId, 'undo')
      expect(await workouts(userId)).toMatchObject([{ durationSec: 5400, managedBy: 'USER' }])
    })

    it('is not undone over a load entered since, when no result was noted', async () => {
      const userId = await acceptOld('old-load', {}, false)
      expect(await current(userId)).toMatchObject({ status: 'ACCEPTED' })
      await prisma.plannedWorkout.updateMany({ where: { userId }, data: { tss: 77 } })
      expect(await current(userId)).toBeNull()
      await expect(answer(userId, 'undo')).rejects.toMatchObject({ statusCode: 409 })
      expect(await workouts(userId)).toMatchObject([{ tss: 77 }])
    })
  })

  it('keeps an accepted change undoable for its day', async () => {
    const userId = await athlete('undoable')
    await planned(userId, '2026-06-09')
    await planned(userId, '2026-06-13')
    await tick()
    vi.setSystemTime(new Date('2026-06-10T18:00:00Z'))
    await answer(userId, 'accept')
    await prisma.wellness.create({
      data: { userId, date: day('2026-06-11'), injury: 'knee pain' }
    })
    await tick('2026-06-11T07:15:00Z')
    expect(await current(userId)).toMatchObject({ kind: 'MISSED', status: 'ACCEPTED' })
    await tick('2026-06-12T07:15:00Z')
    expect(await current(userId)).toMatchObject({ kind: 'UNWELL', status: 'OPEN' })
  })

  it('offers a longer illness once, in two tabs, and tells about it once', async () => {
    const userId = await athlete('two-tabs')
    await planned(userId, '2026-06-11')
    await planned(userId, '2026-06-13')
    await sick(userId)
    await tick()
    await prisma.calendarNote.create({
      data: {
        userId,
        externalId: 'two-tabs',
        source: 'intervals',
        title: 'Sick',
        category: 'SICK',
        startDate: day('2026-06-10'),
        endDate: day('2026-06-15')
      }
    })
    // The newest suggestion counts, so it can't be as old as the first one.
    vi.setSystemTime(new Date('2026-06-10T07:20:00Z'))

    const [one, two] = await Promise.all([current(userId), current(userId)])
    expect(one).toMatchObject({ kind: 'UNWELL', status: 'OPEN' })
    expect(two).toEqual(one)
    expect(await current(userId)).toEqual(one)
    const statuses = await prisma.planProposal.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
      select: { status: true }
    })
    expect(statuses.map(({ status }) => status)).toEqual(['EXPIRED', 'OPEN'])

    await tick('2026-06-11T07:15:00Z')
    expect(await prisma.userNotification.count({ where: { userId } })).toBe(1)
  })

  it('withdraws a move when the day has filled up', async () => {
    const userId = await athlete('filled')
    await planned(userId, '2026-06-09')
    await tick()
    await workout(userId, '2026-06-10')
    expect(await current(userId)).toBeNull()
    await expect(answer(userId, 'accept')).rejects.toMatchObject({ statusCode: 409 })
  })

  it('ends an illness from Intervals.icu on its last day', async () => {
    const userId = await athlete('note')
    await planned(userId, '2026-06-11')
    await prisma.calendarNote.create({
      data: {
        userId,
        externalId: 'note',
        source: 'intervals',
        title: 'Sick',
        category: 'SICK',
        startDate: day('2026-06-07'),
        endDate: day('2026-06-09'),
        rawJson: { end_date_local: '2026-06-09T00:00:00' }
      }
    })
    await expect(tick()).resolves.toMatchObject({ created: 0 })
  })

  it('takes back a change that was saved before it failed', async () => {
    const userId = await athlete('late-failure')
    await planned(userId, '2026-06-11')
    await planned(userId, '2026-06-13')
    await sick(userId)
    const before = await workouts(userId)
    await tick()

    const update = plannedWorkoutRepository.update.bind(plannedWorkoutRepository)
    vi.spyOn(plannedWorkoutRepository, 'update').mockImplementationOnce(async (...args) => {
      await update(...args)
      throw new Error('no connection')
    })
    await expect(answer(userId, 'accept')).rejects.toThrow('no connection')
    expect(await workouts(userId)).toEqual(before)
    expect(await current(userId)).toMatchObject({ status: 'OPEN' })
  })

  it('leaves a move that another tab made when its own is refused', async () => {
    const userId = await athlete('two-tabs')
    const { id } = await planned(userId, '2026-06-09')
    await tick()

    const find = prisma.plannedWorkout.findMany.bind(prisma.plannedWorkout)
    const spy = vi.spyOn(prisma.plannedWorkout, 'findMany')
    // Right after the proposal was checked, before it moves the session
    spy.mockImplementation((async (args: any) => {
      if (!args?.select?.managedBy || !args.select.distanceMeters) return find(args)
      spy.mockRestore()
      await prisma.plannedWorkout.update({ where: { id }, data: { date: day('2026-06-10') } })
      return find(args)
    }) as any)

    await expect(answer(userId, 'accept')).rejects.toMatchObject({ statusCode: 409 })
    expect((await workouts(userId))[0]!.date).toEqual(day('2026-06-10'))
  })

  it('offers no session on the days of an illness noted for later', async () => {
    const userId = await athlete('later-injury')
    await planned(userId, '2026-06-13')
    await sick(userId)
    await prisma.calendarNote.create({
      data: {
        userId,
        source: 'manual',
        externalId: `${userId}-injury`,
        category: 'INJURED',
        title: 'Surgery',
        startDate: day('2026-06-12'),
        endDate: day('2026-06-17')
      }
    })
    await tick()
    expect(await current(userId)).toMatchObject({ kind: 'UNWELL', changes: [{ action: 'SKIP' }] })
  })

  it('takes back a low week once the missing workouts arrive', async () => {
    const userId = await athlete('late-sync')
    for (const date of ['2026-05-18', '2026-05-22', '2026-05-26']) {
      await workout(userId, date, { tss: 100 })
    }
    const done = ['2026-06-07', '2026-06-08', '2026-06-09']
    for (const date of done) await planned(userId, date, { tss: 80 })
    for (const date of ['2026-06-11', '2026-06-14']) await planned(userId, date, { tss: 150 })
    await tick()
    expect(await current(userId)).toMatchObject({ kind: 'LOW_WEEK' })

    for (const date of done) await workout(userId, date, { tss: 80 })

    expect(await current(userId)).toBeNull()
    await expect(answer(userId, 'accept')).rejects.toMatchObject({ statusCode: 409 })
    expect((await workouts(userId)).map(({ durationSec }) => durationSec)).toEqual(
      Array(5).fill(5400)
    )
  })

  it('leaves a session out of a low week once it is done, also without a link (CW-1479)', async () => {
    const userId = await athlete('low-week-done')
    await workout(userId, '2026-05-18', { tss: 100 })
    for (const date of ['2026-06-07', '2026-06-08', '2026-06-09']) {
      await planned(userId, date, { tss: 100 })
    }
    const ahead = { durationSec: 6000, tss: 100 }
    const today = await planned(userId, '2026-06-10', ahead)
    const tomorrow = await planned(userId, '2026-06-11', { ...ahead, type: 'Run' })
    await tick()
    // Equally long sessions come in no fixed order
    expect((await current(userId))?.changes.map(({ workoutId }) => workoutId).sort()).toEqual(
      [today.id, tomorrow.id].sort()
    )

    await workout(userId, '2026-06-10', { ...ahead, date: new Date('2026-06-10T06:00:00Z') })

    // The new suggestion is younger than the one it replaces
    vi.setSystemTime(new Date(NOW).getTime() + 60_000)
    await expect(answer(userId, 'accept')).rejects.toMatchObject({ statusCode: 409 })
    const offer = await current(userId)
    expect(offer?.kind).toBe('LOW_WEEK')
    expect(offer?.changes.map(({ workoutId }) => workoutId)).toEqual([tomorrow.id])
    expect((await workouts(userId)).slice(-2).map(({ durationSec }) => durationSec)).toEqual([
      6000, 6000
    ])
  })

  it('cannot be undone while it is still being accepted, unless that was cut off', async () => {
    const userId = await athlete('running')
    await planned(userId, '2026-06-11')
    await planned(userId, '2026-06-13')
    await sick(userId)
    await tick()
    const update = plannedWorkoutRepository.update.bind(plannedWorkoutRepository)
    let whileRunning: unknown
    vi.spyOn(plannedWorkoutRepository, 'update').mockImplementationOnce(async (...args) => {
      const result = await update(...args)
      whileRunning = await current(userId)
      await expect(answer(userId, 'undo')).rejects.toMatchObject({ statusCode: 409 })
      return result
    })
    await answer(userId, 'accept')
    expect(whileRunning).toBeNull()
    expect(await current(userId)).toMatchObject({ status: 'ACCEPTED' })

    await prisma.planProposal.updateMany({
      where: { userId },
      data: { answeredAt: null, updatedAt: new Date('2026-06-10T07:00:00Z') }
    })
    vi.setSystemTime(new Date('2026-06-10T07:14:00Z'))
    expect(await current(userId)).toBeNull()
    vi.setSystemTime(new Date('2026-06-10T07:16:00Z'))
    await answer(userId, 'undo')
    expect((await workouts(userId)).map(({ durationSec }) => durationSec)).toEqual([5400, 5400])
  })

  it.each([
    ['Today opens', (userId: string) => current(userId)],
    ['the daily check runs', () => tick('2026-06-11T07:15:00Z')]
  ])('finishes an acceptance that was cut off, once %s (CW-1552)', async (_, open) => {
    const userId = await athlete('stopped-acceptance', { user: { nutritionTrackingEnabled: true } })
    await planned(userId, '2026-06-10')
    const shortened = await planned(userId, '2026-06-13')
    const untouched = await planned(userId, '2026-06-14')
    await sick(userId)
    await tick()
    await answer(userId, 'accept')
    // As the server left it when it stopped after it had saved the second of three changes.
    const { durationSec, tss } = untouched
    await markMade(userId, [undefined, undefined, undefined])
    await prisma.plannedWorkout.update({
      where: { id: untouched.id },
      data: { durationSec, tss, structuredWorkout: steps }
    })
    await prisma.planProposal.updateMany({ where: { userId }, data: { answeredAt: null } })
    const { updatedAt: stoppedAt } = await prisma.planProposal.findFirstOrThrow({
      where: { userId }
    })
    const refresh = vi.spyOn(fueling, 'refreshStoredFuelingPlans')
    const publish = vi.spyOn(plannedWorkoutRepository, 'update')
    const stored = () => prisma.planProposal.findFirstOrThrow({ where: { userId } })

    // It may still be running.
    expect(await current(userId)).toBeNull()
    expect(refresh).not.toHaveBeenCalled()

    vi.setSystemTime(Date.now() + 16 * 60 * 1000)
    await open(userId)
    expect(await stored()).toMatchObject({ status: 'ACCEPTED', answeredAt: stoppedAt })
    expect(refresh).toHaveBeenCalledWith(userId, [day('2026-06-10')], 'PlanProposal')
    expect(publish.mock.calls.map(([id]) => id)).toEqual([shortened.id])

    publish.mockClear()
    vi.setSystemTime(new Date('2026-06-10T08:00:00Z'))
    const offered = await current(userId)
    expect(offered!.changes.map(({ date }) => date)).toEqual(['2026-06-10', '2026-06-13'])
    expect(publish).not.toHaveBeenCalled()
    // Not longer than without the stop.
    vi.setSystemTime(stoppedAt.getTime() + 24 * 60 * 60 * 1000)
    expect(await current(userId)).toBeNull()
  })

  it('undoes only the changes that a cut off acceptance had made', async () => {
    const userId = await athlete('own-skip')
    const dates = ['2026-06-10', '2026-06-11', '2026-06-12'] as const
    for (const date of dates) await planned(userId, date)
    await sick(userId)
    await tick()
    const update = prisma.plannedWorkout.updateMany.bind(prisma.plannedWorkout)
    await answer(userId, 'accept')
    const stored = () => prisma.planProposal.findFirstOrThrow({ where: { userId } })
    expect((await stored()).changes).toMatchObject(dates.map((date) => ({ date, isMade: true })))
    // As it was left after the first of the changes. Then the athlete skips the last one.
    await update({ where: { userId, date: day(dates[1]) }, data: { completionStatus: 'PENDING' } })
    await markMade(userId, [true, false, false])
    await prisma.planProposal.updateMany({ where: { userId }, data: { answeredAt: null } })

    vi.setSystemTime(Date.now() + 16 * 60 * 1000)
    expect((await current(userId))!.changes).toMatchObject([{ date: dates[0] }])
    await answer(userId, 'undo')
    expect((await workouts(userId)).map((w) => w.completionStatus)).toEqual([
      'PENDING',
      'PENDING',
      'SKIPPED'
    ])
  })

  it('notes each change together with the change itself', async () => {
    const userId = await athlete('noted')
    for (const date of ['2026-06-10', '2026-06-11', '2026-06-13']) await planned(userId, date)
    await sick(userId)
    await tick()
    let whileRunning: unknown
    const update = plannedWorkoutRepository.update.bind(plannedWorkoutRepository)
    vi.spyOn(plannedWorkoutRepository, 'update').mockImplementationOnce(async (...args) => {
      whileRunning = (await prisma.planProposal.findFirstOrThrow({ where: { userId } })).changes
      return update(...args)
    })
    await answer(userId, 'accept')
    expect(whileRunning).toMatchObject([{ isMade: true }, { isMade: true }, { isMade: false }])
  })

  it.each([
    ['is on Intervals.icu already', { syncStatus: 'SYNCED' }, 60],
    ['was changed since', { durationSec: 4000, tss: 50 }, 60],
    ['belongs to a suggestion of long ago', {}, 11 * 24 * 60]
  ])('does not publish a session of a cut off acceptance that %s', async (_, data, minutes) => {
    const userId = await athlete('stopped-long-ago')
    await planned(userId, '2026-06-11')
    const { id } = await planned(userId, '2026-06-13')
    await sick(userId)
    await tick()
    await answer(userId, 'accept')
    await prisma.plannedWorkout.update({ where: { id }, data })
    await prisma.planProposal.updateMany({ where: { userId }, data: { answeredAt: null } })
    const publish = vi.spyOn(plannedWorkoutRepository, 'update')

    vi.setSystemTime(Date.now() + minutes * 60 * 1000)
    await current(userId)
    expect(publish.mock.calls.filter(([updated]) => updated === id)).toEqual([])
  })

  it('changes nothing when one of the changes fails', async () => {
    const userId = await athlete('failing')
    await planned(userId, '2026-06-11')
    await planned(userId, '2026-06-13')
    await sick(userId)
    const before = await workouts(userId)
    await tick()

    vi.spyOn(plannedWorkoutRepository, 'update').mockRejectedValueOnce(new Error('no connection'))
    await expect(answer(userId, 'accept')).rejects.toThrow('no connection')
    expect(await workouts(userId)).toEqual(before)
    expect(await current(userId)).toMatchObject({ status: 'OPEN' })
  })

  it('withdraws a proposal when the plan has changed', async () => {
    const userId = await athlete('changed')
    const workout = await planned(userId, '2026-06-09')
    await tick()
    await prisma.plannedWorkout.update({
      where: { id: workout.id },
      data: { date: day('2026-06-12') }
    })

    expect(await current(userId)).toBeNull()
    await expect(answer(userId, 'accept')).rejects.toMatchObject({ statusCode: 409 })
    expect((await workouts(userId))[0]!.date).toEqual(day('2026-06-12'))
  })

  it('withdraws any proposal when a race moves onto one of its days', async () => {
    const userId = await athlete('race-moved')
    await planned(userId, '2026-06-10')
    await sick(userId)
    await tick()
    expect(await current(userId)).toMatchObject({ kind: 'UNWELL' })

    await prisma.event.create({ data: { userId, title: 'Race', date: day('2026-06-10') } })

    expect(await current(userId)).toBeNull()
    await expect(answer(userId, 'accept')).rejects.toMatchObject({ statusCode: 409 })
    expect((await workouts(userId))[0]).toMatchObject({ completionStatus: 'PENDING' })
  })

  it('shortens from the load as it is now, and restores that (CW-1430)', async () => {
    const userId = await athlete('load')
    const session = await planned(userId, '2026-06-13', { structuredWorkout: undefined })
    await sick(userId)
    await tick()
    await prisma.plannedWorkout.update({ where: { id: session.id }, data: { tss: 120 } })

    expect(await current(userId)).toMatchObject({ changes: [{ fromTss: 120, toTss: 73 }] })
    await answer(userId, 'accept')
    expect(await workouts(userId)).toMatchObject([{ durationSec: 3300, tss: 73 }])
    await answer(userId, 'undo')
    expect(await workouts(userId)).toMatchObject([{ durationSec: 5400, tss: 120 }])
  })

  it('moves no session into a holiday that is still to begin (CW-1430)', async () => {
    const userId = await athlete('holiday')
    await planned(userId, '2026-06-09')
    // Friday only
    await prisma.trainingAvailability.createMany({
      data: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        userId,
        dayOfWeek,
        morning: dayOfWeek === 5
      }))
    })
    await tick()
    expect(await current(userId)).toMatchObject({ changes: [{ to: '2026-06-12' }] })

    await prisma.calendarNote.create({
      data: {
        userId,
        externalId: `${userId}-note`,
        source: 'manual',
        category: 'HOLIDAY',
        title: 'Away',
        startDate: day('2026-06-12')
      }
    })
    expect(await current(userId)).toBeNull()
    await expect(answer(userId, 'accept')).rejects.toMatchObject({ statusCode: 409 })
  })

  it('moves no session into a stage race that began long ago', async () => {
    const userId = await athlete('long-race')
    await planned(userId, '2026-06-09')
    await prisma.event.create({
      data: { userId, title: 'Tour', date: day('2026-06-01'), endDate: day('2026-06-14') }
    })
    await tick()

    expect(await current(userId)).toBeNull()
  })

  const note = (userId: string, startDate: string, endDate: string) =>
    prisma.calendarNote.create({
      data: {
        userId,
        externalId: `${userId}-note`,
        source: 'manual',
        category: 'SICK',
        title: 'Flu',
        startDate: day(startDate),
        endDate: day(endDate)
      }
    })

  it('replaces the days off when the illness gets longer (CW-1455)', async () => {
    const userId = await athlete('longer')
    await planned(userId, '2026-06-11')
    await planned(userId, '2026-06-13')
    await sick(userId)
    await tick()
    const offered = await current(userId)
    expect(offered?.changes.map(({ action }) => action)).toEqual(['SKIP', 'SHORTEN'])

    await note(userId, '2026-06-10', '2026-06-14')
    vi.setSystemTime(new Date('2026-06-10T08:00:00Z'))
    // The athlete still sees the first one.
    await expect(
      answerPlanProposal(userId, 'Europe/Budapest', offered!.id, 'accept')
    ).rejects.toMatchObject({ statusCode: 409 })
    expect(await workouts(userId)).toMatchObject([
      { completionStatus: 'PENDING' },
      { completionStatus: 'PENDING', durationSec: 5400 }
    ])

    const renewed = await current(userId)
    expect(renewed?.id).not.toBe(offered!.id)
    expect(renewed?.changes.map(({ action }) => action)).toEqual(['SKIP', 'SKIP'])
    expect((await current(userId))?.id).toBe(renewed!.id)
    await answer(userId, 'accept')
    expect(await workouts(userId)).toMatchObject([
      { completionStatus: 'SKIPPED' },
      { completionStatus: 'SKIPPED' }
    ])
  })

  it('shows the new days off right away, and none once the illness is taken back', async () => {
    const userId = await athlete('shown')
    await planned(userId, '2026-06-13')
    await sick(userId)
    await tick()
    const { id } = await note(userId, '2026-06-10', '2026-06-14')
    vi.setSystemTime(new Date('2026-06-10T08:00:00Z'))
    expect(await current(userId)).toMatchObject({ changes: [{ action: 'SKIP' }] })
    expect(await prisma.planProposal.count({ where: { userId, status: 'OPEN' } })).toBe(1)

    await prisma.calendarNote.delete({ where: { id } })
    await prisma.wellness.deleteMany({ where: { userId } })
    expect(await current(userId)).toBeNull()
  })

  it('reads an illness that was logged in chat (CW-1455)', async () => {
    const log = (userId: string, eventType: 'WELLNESS_CHECK' | 'SYMPTOM') =>
      prisma.athleteJourneyEvent.create({
        data: {
          userId,
          eventType,
          category: 'FATIGUE',
          timestamp: new Date('2026-06-10T06:00:00Z')
        }
      })
    const ill = await athlete('chat-ill')
    const tired = await athlete('chat-tired')
    for (const userId of [ill, tired]) {
      await planned(userId, '2026-06-09')
      await planned(userId, '2026-06-12')
    }
    await log(ill, 'WELLNESS_CHECK')
    await log(tired, 'SYMPTOM')
    await tick()
    expect(await current(ill)).toMatchObject({ kind: 'UNWELL', changes: [{ action: 'SKIP' }] })
    expect((await current(tired))?.kind).not.toBe('UNWELL')
  })

  it('skips the open run of a day with a swim (CW-1455)', async () => {
    const userId = await athlete('swim')
    await planned(userId, '2026-06-10', { type: 'Run' })
    await workout(userId, '2026-06-10', { type: 'Swim', date: new Date('2026-06-10T05:00:00Z') })
    await sick(userId)
    await tick()
    expect(await current(userId)).toMatchObject({ changes: [{ action: 'SKIP' }] })
  })

  it('moves a session into a slot for it, and back to its time (CW-1455)', async () => {
    const userId = await athlete('slot')
    const { id } = await planned(userId, '2026-06-09', { type: 'Run', startTime: '06:00' })
    const slots = (activityTypes: string[], duration: number) => [
      { startTime: '18:00', duration, activityTypes }
    ]
    await prisma.trainingAvailability.createMany({
      data: [
        { userId, dayOfWeek: 3, evening: true, slots: slots(['Swim'], 120) },
        { userId, dayOfWeek: 4, evening: true, slots: slots(['Run'], 30) },
        { userId, dayOfWeek: 5, evening: true, slots: slots(['Run'], 120) }
      ]
    })
    const startTime = async () =>
      (await prisma.plannedWorkout.findUniqueOrThrow({ where: { id } })).startTime
    await tick()
    expect(await current(userId)).toMatchObject({ changes: [{ to: '2026-06-12' }] })

    await answer(userId, 'accept')
    expect(await startTime()).toBe('18:00')
    await answer(userId, 'undo')
    expect(await startTime()).toBe('06:00')
    expect((await workouts(userId))[0]!.date).toEqual(day('2026-06-09'))
  })

  it('eases a week after training that only has a heart rate load (CW-1455)', async () => {
    const userId = await athlete('no-tss')
    for (const date of ['2026-05-18', '2026-05-22', '2026-05-26']) {
      await workout(userId, date, { tss: null, trainingLoad: 100 })
    }
    for (const date of ['2026-06-07', '2026-06-08', '2026-06-09', '2026-06-11', '2026-06-14']) {
      const isAhead = date > '2026-06-10'
      await planned(userId, date, isAhead ? { tss: 150 } : { tss: 80 })
    }
    await tick()
    expect(await current(userId)).toMatchObject({ kind: 'LOW_WEEK' })
  })

  it('asks again the next day without another notice, but not after a no', async () => {
    const userId = await athlete('again')
    await planned(userId, '2026-06-09')
    await tick()
    await tick('2026-06-10T08:15:00Z')
    expect(await prisma.planProposal.count({ where: { userId } })).toBe(1)

    await tick('2026-06-11T07:15:00Z')
    expect(await current(userId)).toMatchObject({ changes: [{ to: '2026-06-11' }] })
    expect(await prisma.userNotification.count({ where: { userId } })).toBe(1)

    await answer(userId, 'dismiss')
    expect(await current(userId)).toBeNull()
    await tick('2026-06-12T07:15:00Z')
    expect(await current(userId)).toBeNull()
  })

  it('leaves out other plans, accounts that nobody opens and other times of day', async () => {
    const cases = {
      'old-plan': { plan: { status: 'COMPLETED' } },
      template: { plan: { isTemplate: true } },
      away: { user: { lastLoginAt: new Date('2026-04-01T10:00:00Z') } },
      'new-york': { user: { timezone: 'America/New_York' } }
    }
    for (const [name, data] of Object.entries(cases)) {
      await planned(await athlete(name, data), '2026-06-09')
    }
    await expect(tick()).resolves.toMatchObject({ created: 0, failed: 0 })
  })

  it('does not answer for another athlete', async () => {
    const userId = await athlete('mine')
    await planned(userId, '2026-06-09')
    await tick()
    const other = await athlete('other')
    const { id } = await prisma.planProposal.findFirstOrThrow({ where: { userId } })
    await expect(answerPlanProposal(other, 'UTC', id, 'accept')).rejects.toMatchObject({
      statusCode: 404
    })
  })
})
