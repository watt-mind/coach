import { beforeEach, expect, it, vi } from 'vitest'

const jobs = vi.hoisted(() => ({
  byId: {} as Record<string, { name: string; status: string }>,
  running: [] as string[]
}))

vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getQuery', (event: any) => event.query)
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({
  isTaskRunningForUser: async (name: string) => jobs.running.includes(name),
  getTaskStatus: async (name: string, id: string) => {
    const job = jobs.byId[id]
    if (job?.name !== name) return { isRunning: false, status: 'NOT_FOUND' }
    return { isRunning: job.status === 'EXECUTING', status: job.status }
  }
}))

const read = async (query: object = {}) => {
  const { default: handler } = await import('../../../../../server/api/recommendations/status.get')
  return (handler as any)({ query })
}

beforeEach(() => {
  jobs.byId = {}
  jobs.running = []
})

it.each([
  ['generate-score-explanations', 'analysis'],
  ['generate-recommendations', 'recommendation'],
  ['recommend-today-activity', 'recommendation']
])('finds a running %s with and without its ID', async (name, task) => {
  jobs.byId['job-1'] = { name, status: 'EXECUTING' }
  jobs.running = [name]
  expect(await read({ jobId: 'job-1' })).toEqual({ isRunning: true, task, status: 'EXECUTING' })
  expect(await read()).toEqual({ isRunning: true, task })
})

it.each(['COMPLETED', 'FAILED', 'NOT_FOUND'])('tells that a job is %s', async (status) => {
  if (status !== 'NOT_FOUND') jobs.byId['job-1'] = { name: 'generate-recommendations', status }
  expect(await read({ jobId: 'job-1' })).toEqual({ isRunning: false, task: null, status })
})
