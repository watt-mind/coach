import { beforeAll, beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  run: { taskIdentifier: '', tags: [] as string[] },
  updateWorkout: vi.fn(),
  updateNutrition: vi.fn(),
  updateWellness: vi.fn(),
  updateAdherence: vi.fn(),
  updateStructureRun: vi.fn()
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({
  getTaskRun: async () => mocks.run,
  cancelTaskRun: async () => ({ canceled: true })
}))
vi.mock('../../../../../server/utils/task-run-events', () => ({
  publishTaskRunUpdateEvent: async () => {}
}))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { updateAnalysis: mocks.updateWorkout }
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { updateMany: mocks.updateNutrition }
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    wellness: { updateMany: mocks.updateWellness },
    planAdherence: { updateMany: mocks.updateAdherence },
    workoutStructureGenerationRun: { updateMany: mocks.updateStructureRun }
  }
}))

let handler: any
beforeAll(async () => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('getRouterParam', () => 'redis:1')
  handler = (await import('../../../../../server/api/runs/[id].delete')).default
})
beforeEach(() => vi.clearAllMocks())

const cancel = (taskIdentifier: string, tag: string) => {
  mocks.run = { taskIdentifier, tags: ['user:user-1', tag] }
  return handler({})
}
const unfinished = { in: ['PENDING', 'PROCESSING'] }

it('ends the workout analysis that waited for the cancelled job', async () => {
  await cancel('analyze-workout', 'workout:w1')
  expect(mocks.updateWorkout).toHaveBeenCalledWith(
    'w1',
    unfinished.in,
    { aiAnalysisStatus: 'FAILED' },
    { userId: 'user-1' }
  )
  expect(mocks.updateAdherence).not.toHaveBeenCalled()
})

it('ends the plan comparison', async () => {
  await cancel('analyze-plan-adherence', 'workout:w1')
  expect(mocks.updateAdherence).toHaveBeenCalledWith({
    where: { workoutId: 'w1', workout: { userId: 'user-1' }, analysisStatus: unfinished },
    data: { analysisStatus: 'FAILED' }
  })
  expect(mocks.updateWorkout).not.toHaveBeenCalled()
})

it('ends the nutrition analysis', async () => {
  await cancel('analyze-nutrition', 'nutrition:n1')
  expect(mocks.updateNutrition).toHaveBeenCalledWith(
    { id: 'n1', userId: 'user-1', aiAnalysisStatus: unfinished },
    { aiAnalysisStatus: 'FAILED' }
  )
})

it('frees the planned workout whose steps were being generated', async () => {
  await cancel('generate-structured-workout', 'planned-workout:p1')
  expect(mocks.updateStructureRun).toHaveBeenCalledWith({
    where: { triggerRunId: 'redis:1', userId: 'user-1', status: { in: ['PENDING', 'RUNNING'] } },
    data: expect.objectContaining({ status: 'FAILED' })
  })
})
it('releases a queued wellness analysis on cancellation', async () => {
  await cancel('analyze-wellness', 'wellness:w')
  expect(mocks.updateWellness).toHaveBeenCalledWith({
    where: { id: 'w', userId: 'user-1', aiAnalysisStatus: unfinished },
    data: { aiAnalysisStatus: 'FAILED' }
  })
})
