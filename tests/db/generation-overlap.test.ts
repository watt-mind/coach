import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { generateStructuredAnalysis } from '../../server/utils/gemini'
import { autoUploadPlannedWorkoutToIntervalsIfEnabled } from '../../server/utils/intervals-sync'
import { runGenerateWeeklyPlan } from '../../trigger/generate-weekly-plan'
import { runGenerateTrainingBlock } from '../../trigger/generate-training-block'

vi.mock('../../trigger/init', () => ({}))
vi.mock('../../server/utils/gemini', async (original) => ({
  ...(await original<object>()),
  generateStructuredAnalysis: vi.fn()
}))
vi.mock('../../server/utils/intervals-sync', async (original) => ({
  ...(await original<object>()),
  autoUploadPlannedWorkoutToIntervalsIfEnabled: vi.fn()
}))
vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: async () => ({ id: 'job' }) }))
const userId = 'generation-overlap'
const startDate = new Date('2032-01-05')
const requestedAt = new Date().toISOString()
const ai = vi.mocked(generateStructuredAnalysis)
const upload = vi.mocked(autoUploadPlannedWorkoutToIntervalsIfEnabled)
beforeEach(async () => {
  ai.mockReset()
  upload.mockReset()
  await prisma.user.create({
    data: { id: userId, email: userId + '@example.test', timezone: 'UTC' }
  })
  await prisma.trainingPlan.create({
    data: {
      id: userId,
      userId,
      status: 'ACTIVE',
      startDate,
      blocks: {
        create: {
          id: userId,
          order: 1,
          name: 'Base',
          type: 'BASE',
          primaryFocus: 'AEROBIC_ENDURANCE',
          startDate,
          durationWeeks: 1,
          weeks: {
            create: {
              id: userId,
              weekNumber: 1,
              startDate,
              endDate: new Date('2032-01-11'),
              volumeTargetMinutes: 120,
              tssTarget: 80
            }
          }
        }
      }
    }
  })
})
afterEach(async () => {
  await prisma.user.deleteMany({ where: { id: userId } })
})
const generate = {
  week: () =>
    runGenerateWeeklyPlan({
      userId,
      startDate,
      requestedAt,
      trainingWeekId: userId,
      planId: userId
    }),
  block: () => runGenerateTrainingBlock({ userId, blockId: userId, requestedAt })
}
const answer = (title: string) => {
  const days = [1, 3].map((dayOfWeek) => ({
    date: '2032-01-0' + (4 + dayOfWeek),
    dayOfWeek,
    workoutType: 'Ride',
    type: 'Ride',
    title,
    description: 'Easy ride',
    durationMinutes: 60,
    targetTSS: 40,
    tssEstimate: 40,
    intensity: 'easy',
    reasoningText: 'Endurance'
  }))
  return { days, weekSummary: 'Base', totalTSS: 80, weeks: [{ weekNumber: 1, workouts: days }] }
}
const calendar = () =>
  prisma.plannedWorkout.findMany({
    where: { userId },
    orderBy: { date: 'asc' },
    select: { id: true, title: true }
  })
it.each(Object.entries(generate))(
  'overlapping attempts of one %s keep the saved sessions',
  async (name, run) => {
    const pending = Promise.withResolvers<any>()
    ai.mockReturnValueOnce(pending.promise).mockResolvedValue(answer('Saved'))
    const first = run()
    await Promise.race([
      vi.waitFor(() => expect(ai).toHaveBeenCalledOnce(), { timeout: 3000 }),
      first.then((v) => {
        throw new Error(JSON.stringify(v))
      })
    ])
    const second = await run()
    const saved = await calendar()
    pending.resolve(answer('Older'))
    const result = await first
    if (name === 'week') expect(result).toEqual(second)
    expect(second).toMatchObject({ success: true })
    expect(saved).toHaveLength(2)
    expect(await calendar()).toEqual(saved)
  }
)

it('publishes a saved week when the attempt that saved it stopped before', async () => {
  ai.mockResolvedValue(answer('Saved'))
  upload.mockRejectedValueOnce(new Error('The worker stopped'))
  await expect(generate.week()).rejects.toThrow('The worker stopped')
  const saved = await calendar()
  upload.mockClear()

  expect(await generate.week()).toMatchObject({ success: true })
  expect(await calendar()).toEqual(saved)
  expect(upload.mock.calls.map(([{ id }]) => id).sort()).toEqual(saved.map(({ id }) => id).sort())

  // What is published already is not sent again.
  await prisma.plannedWorkout.updateMany({ where: { userId }, data: { syncStatus: 'SYNCED' } })
  upload.mockClear()
  await generate.week()
  expect(upload).not.toHaveBeenCalled()
})

it.each(['before the run', 'while the model answers'])(
  'keeps a recommendation accepted %s (CW-1596)',
  async (when) => {
    const accepted = await prisma.plannedWorkout.create({
      data: {
        userId,
        externalId: `ai_gen_${userId}_2032-01-07_1`,
        date: new Date('2032-01-07'),
        title: 'Accepted',
        type: 'Ride',
        durationSec: 1800,
        tss: 20,
        managedBy: 'COACH_WATTS',
        trainingWeekId: userId
      }
    })
    const accept = () =>
      prisma.activityRecommendation.create({
        data: {
          userId,
          date: accepted.date,
          recommendation: 'modify',
          confidence: 1,
          reasoning: 'Tired',
          status: 'COMPLETED',
          userAccepted: true,
          plannedWorkoutId: accepted.id
        }
      })
    if (when === 'before the run') await accept()
    ai.mockImplementation((async () => {
      if (when !== 'before the run' && ai.mock.calls.length === 1) await accept()
      return answer('New')
    }) as any)

    expect(await generate.week()).toMatchObject({ success: true })
    expect((await calendar()).map(({ title }) => title)).toEqual(['New', 'Accepted'])
  }
)

it('replaces a session on the plan page whose recommendation was accepted before the request', async () => {
  await prisma.plannedWorkout.create({
    data: {
      userId,
      externalId: `ai_gen_${userId}_2032-01-07_1`,
      date: new Date('2032-01-07'),
      title: 'Accepted',
      type: 'Ride',
      managedBy: 'COACH_WATTS',
      trainingWeekId: userId,
      recommendations: {
        create: {
          userId,
          date: new Date('2032-01-07'),
          recommendation: 'modify',
          confidence: 1,
          reasoning: 'Tired',
          userAccepted: true,
          updatedAt: new Date('2025-01-01')
        }
      }
    }
  })
  ai.mockResolvedValue(answer('New'))
  expect(await generate.week()).toMatchObject({ success: true })
  expect((await calendar()).map(({ title }) => title)).toEqual(['New', 'New'])
})
