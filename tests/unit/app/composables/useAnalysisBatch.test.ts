// @vitest-environment nuxt
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { beforeEach, expect, it, vi } from 'vitest'
import { useAnalysisBatch } from '../../../../app/composables/useAnalysisBatch'

const runs = vi.hoisted(() => ({
  completed: undefined as unknown as (run: object) => Promise<void>,
  failed: undefined as unknown as (run: object) => Promise<void>,
  statuses: [] as string[]
}))
mockNuxtImport('useUserRuns', () => () => ({ refresh: vi.fn() }))
mockNuxtImport('useUserRunsState', () => () => ({
  onTaskCompleted: (_: string, callback: typeof runs.completed) => (runs.completed = callback),
  onTaskFailed: (_: string, callback: typeof runs.failed, options: { statuses: string[] }) => {
    runs.failed = callback
    runs.statuses = options.statuses
  }
}))

const refresh = vi.fn(async () => {})
const announce = vi.fn()
const answer = (...ids: string[]) => ({
  triggered: ids.length,
  results: [...ids.map((jobId) => ({ queued: true, jobId })), { queued: false }]
})
let batch: ReturnType<typeof useAnalysisBatch>

beforeEach(() => {
  vi.clearAllMocks()
  batch = useAnalysisBatch('analyze-workout', { refresh, announce })
})

it('ends with the last analysis and reloads the records after each one, also a failed one', async () => {
  await batch.start(async () => answer('a', 'b'))
  await runs.completed({ id: 'a' })
  expect(batch.isRunning.value).toBe(true)
  expect(announce).not.toHaveBeenCalled()

  const failure = { id: 'b', status: 'FAILED' }
  await runs.failed(failure)
  expect(batch.isRunning.value).toBe(false)
  expect(refresh).toHaveBeenCalledTimes(2)
  expect(announce.mock.calls).toEqual([[{ completed: true, failure }]])
})

it('does not wait for an analysis that ended before the answer arrived', async () => {
  await batch.start(async () => {
    await runs.completed({ id: 'a' })
    return answer('a')
  })
  expect(batch.isRunning.value).toBe(false)
  expect(announce).toHaveBeenCalledExactlyOnceWith({ completed: true, failure: undefined })
})

it('ends with a cancelled analysis and calls it neither finished nor failed', async () => {
  expect(runs.statuses).toEqual(expect.arrayContaining(['CANCELED', 'TIMED_OUT']))
  await batch.start(async () => answer('a'))
  await runs.failed({ id: 'a', status: 'CANCELED' })
  expect(batch.isRunning.value).toBe(false)
  expect(refresh).toHaveBeenCalled()
  expect(announce).not.toHaveBeenCalled()
})

it('announces an analysis from elsewhere without ending the batch', async () => {
  await batch.start(async () => answer('a'))
  await runs.completed({ id: 'other' })
  expect(announce).toHaveBeenCalledOnce()
  expect(batch.isRunning.value).toBe(true)
})

it('is not running after a refused request or one that started nothing', async () => {
  await expect(batch.start(() => Promise.reject(new Error('offline')))).rejects.toThrow('offline')
  expect(batch.isRunning.value).toBe(false)
  await batch.start(async () => ({ triggered: 0 }))
  expect(batch.isRunning.value).toBe(false)
})
