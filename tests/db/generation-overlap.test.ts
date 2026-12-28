import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { generateStructuredAnalysis } from '../../server/utils/gemini'
import { runGenerateWeeklyPlan } from '../../trigger/generate-weekly-plan'
import { runGenerateTrainingBlock } from '../../trigger/generate-training-block'

vi.mock('../../trigger/init', () => ({}))
vi.mock('../../server/utils/gemini', async (original) => ({
  ...(await original<object>()),
  generateStructuredAnalysis: vi.fn()
}))
vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: async () => ({ id: 'job' }) }))
const userId = 'generation-overlap'
const startDate = new Date('2032-01-05')
const requestedAt = new Date().toISOString()
const ai = vi.mocked(generateStructuredAnalysis)
beforeEach(async () => {
  ai.mockReset()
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
