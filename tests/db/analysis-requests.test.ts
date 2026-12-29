import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { generateStructuredAnalysis } from '../../server/utils/gemini'
import { runAnalyzeNutrition } from '../../trigger/analyze-nutrition'
import { analyzeWorkoutTask } from '../../trigger/analyze-workout'
import { runWorkoutAnalysis } from '../../server/utils/services/workoutAnalysisService'
import { nutritionRepository } from '../../server/utils/repositories/nutritionRepository'
import { workoutRepository } from '../../server/utils/repositories/workoutRepository'
vi.mock('../../trigger/init', () => ({}))
vi.mock('@trigger.dev/sdk/v3', async (original) => ({
  ...(await original<object>()),
  task: (definition: any) => definition
}))
vi.mock('../../server/utils/gemini', async (original) => ({
  ...(await original<object>()),
  generateStructuredAnalysis: vi.fn()
}))
const id = 'analysis-request'
const date = new Date('2026-10-12')
const ai = vi.mocked(generateStructuredAnalysis)
beforeEach(async () => {
  ai.mockReset()
  await prisma.user.create({
    data: {
      id,
      email: id + '@example.test',
      timezone: 'UTC',
      nutrition: { create: { id, date, calories: 2000, aiAnalysisStatus: 'PENDING' } },
      workouts: {
        create: {
          id,
          title: 'Ride',
          type: 'Ride',
          date,
          source: 'manual',
          durationSec: 3600,
          externalId: id,
          aiAnalysisStatus: 'PENDING'
        }
      }
    }
  })
})
afterEach(async () => {
  await prisma.user.deleteMany({ where: { id } })
})
const jobs = {
  nutrition: () => runAnalyzeNutrition({ nutritionId: id }),
  worker: () => runWorkoutAnalysis({ workoutId: id }),
  trigger: () => (analyzeWorkoutTask as any).run({ workoutId: id })
}
it.each(Object.entries(jobs))(
  'a failed %s analysis leaves a fresh request pending',
  async (name, run) => {
    const answer = Promise.withResolvers<never>()
    ai.mockReturnValueOnce(answer.promise)
    const old = run()
    await Promise.race([
      vi.waitFor(() => expect(ai).toHaveBeenCalledOnce(), { timeout: 3000 }),
      old.then(() => {
        throw new Error('No AI request')
      })
    ])
    if (name === 'nutrition') {
      const entry = await prisma.nutrition.update({
        where: { id },
        data: { calories: 2400, aiAnalysisStatus: 'NOT_STARTED' }
      })
      expect(await nutritionRepository.claimAnalysis(entry)).toBe(true)
    } else {
      await workoutRepository.markAnalysisOutdated(id)
      await workoutRepository.updateStatus(id, 'PENDING')
    }
    answer.reject(new Error('Model timed out'))
    await expect(old).rejects.toThrow('Model timed out')
    const current =
      name === 'nutrition'
        ? await prisma.nutrition.findUnique({ where: { id } })
        : await prisma.workout.findUnique({ where: { id } })
    expect(current?.aiAnalysisStatus).toBe('PENDING')
  }
)

it.each(['worker', 'trigger'] as const)(
  'a skipped %s analysis leaves a fresh request pending',
  async (name) => {
    const { bodyMetricResolver } = await import('../../server/utils/services/bodyMetricResolver')
    await prisma.workout.update({ where: { id }, data: { durationSec: 0 } })
    const resolveWeight = bodyMetricResolver.resolveEffectiveWeight.bind(bodyMetricResolver)
    const weight = vi.spyOn(bodyMetricResolver, 'resolveEffectiveWeight')
    weight.mockImplementationOnce(async (...args) => {
      await prisma.workout.update({
        where: { id },
        data: { durationSec: 3600, aiAnalysisStatus: 'PENDING' }
      })
      return resolveWeight(...args)
    })
    try {
      await expect(jobs[name]()).resolves.toMatchObject({ reason: 'EMPTY_SESSION' })
      expect((await prisma.workout.findUniqueOrThrow({ where: { id } })).aiAnalysisStatus).toBe(
        'PENDING'
      )
    } finally {
      weight.mockRestore()
    }
  }
)
