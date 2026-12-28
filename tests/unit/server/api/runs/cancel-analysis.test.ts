import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  run: { id: 'redis:1', taskIdentifier: '', tags: [] as string[] },
  listActive: vi.fn(async (): Promise<any[]> => []),
  updateWorkout: vi.fn(),
  updateNutrition: vi.fn(),
  updateWellness: vi.fn(),
  updateAdherence: vi.fn(),
  updateStructureRun: vi.fn(),
  findWorkout: vi.fn(async (): Promise<any> => null),
  findWellness: vi.fn(async (): Promise<any> => null),
  findNutrition: vi.fn(async (): Promise<any> => null)
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({
  getTaskRun: async () => mocks.run,
  cancelTaskRun: async () => ({ canceled: true }),
  listActiveTaskRuns: mocks.listActive
}))
vi.mock('../../../../../server/utils/task-run-events', () => ({
  publishTaskRunUpdateEvent: async () => {}
}))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { updateAnalysis: mocks.updateWorkout }
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { updateMany: mocks.updateNutrition, getById: mocks.findNutrition }
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    workout: { findFirst: mocks.findWorkout },
    wellness: { findFirst: mocks.findWellness, updateMany: mocks.updateWellness },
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
  mocks.run = { id: 'redis:1', taskIdentifier, tags: ['user:user-1', tag] }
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

it.each([
  ['the earlier result', { aiAnalysis: 'Good', overallScore: 7 }, 'COMPLETED'],
  [
    'an outdated result',
    { aiAnalysis: 'Good', overallScore: null, aiAnalysisJson: { scores: { overall: 7 } } },
    'OUTDATED'
  ]
])('keeps %s when a repeat is cancelled', async (_, stored, status) => {
  mocks.findWorkout.mockResolvedValueOnce(stored)
  await cancel('analyze-workout', 'workout:w1')
  expect(mocks.updateWorkout).toHaveBeenCalledWith(
    'w1',
    unfinished.in,
    { aiAnalysisStatus: status },
    { userId: 'user-1' }
  )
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

it.each([
  ['wellness', mocks.findWellness, mocks.updateWellness],
  ['nutrition', mocks.findNutrition, mocks.updateNutrition]
])('keeps the earlier %s analysis when a repeat is cancelled', async (kind, find, update) => {
  find.mockResolvedValueOnce({ aiAnalysisJson: { summary: 'Good' } })
  await cancel(`analyze-${kind}`, `${kind}:x`)
  expect(JSON.stringify(update.mock.calls[0])).toContain('"aiAnalysisStatus":"COMPLETED"')
})

describe('beside another run of the same task', () => {
  const other = (id: string, tag: string) => ({ id, tags: ['user:user-1', tag] })

  it.each([
    ['analyze-workout', 'workout:w1', mocks.updateWorkout],
    ['analyze-plan-adherence', 'workout:w1', mocks.updateAdherence],
    ['analyze-wellness', 'wellness:w1', mocks.updateWellness],
    ['analyze-nutrition', 'nutrition:w1', mocks.updateNutrition]
  ])('leaves the status of %s to the newer run', async (task, tag, update) => {
    mocks.listActive.mockResolvedValueOnce([other('redis:2', tag)])
    await expect(cancel(task, tag)).resolves.toEqual({ success: true })
    expect(mocks.listActive).toHaveBeenCalledWith(task, 'user-1')
    expect(update).not.toHaveBeenCalled()
  })

  it('ends the analysis when the other run is of another workout or is the cancelled one', async () => {
    mocks.listActive.mockResolvedValueOnce([
      other('redis:1', 'workout:w1'),
      other('redis:2', 'workout:w2')
    ])
    await cancel('analyze-workout', 'workout:w1')
    expect(mocks.updateWorkout).toHaveBeenCalledOnce()
  })

  it('leaves the status alone when the runs cannot be read', async () => {
    mocks.listActive.mockRejectedValueOnce(new Error('Redis is down'))
    await expect(cancel('analyze-workout', 'workout:w1')).resolves.toEqual({ success: true })
    expect(mocks.updateWorkout).not.toHaveBeenCalled()
  })
})
