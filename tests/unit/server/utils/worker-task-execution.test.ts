import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  registerTaskHandler,
  getTaskHandler,
  hasTaskHandler,
  getCurrentTaskExecution,
  executeRegisteredTask
} from '../../../../server/utils/task-registry'

describe('Worker Task Execution Registry', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('registers and executes a task handler successfully', async () => {
    const mockHandler = vi.fn().mockResolvedValue({ status: 'PROCESSED', count: 5 })
    registerTaskHandler('test-ingest-task', mockHandler)

    expect(hasTaskHandler('test-ingest-task')).toBe(true)
    expect(getTaskHandler('test-ingest-task')).toBe(mockHandler)

    const result = await executeRegisteredTask('test-ingest-task', { userId: 'user_123' })

    expect(mockHandler).toHaveBeenCalledWith({ userId: 'user_123' }, undefined)
    expect(result).toEqual({ status: 'PROCESSED', count: 5 })
  })

  it('throws an informative error if executing an unregistered task', async () => {
    expect(hasTaskHandler('unregistered-task')).toBe(false)
    await expect(executeRegisteredTask('unregistered-task', {})).rejects.toThrow(
      '[TaskRegistry] No handler registered for task: unregistered-task'
    )
  })

  it('does not start a handler whose deadline has already passed', async () => {
    const handler = vi.fn()
    registerTaskHandler('test-expired-task', handler)

    await expect(
      executeRegisteredTask('test-expired-task', {}, { signal: AbortSignal.abort('expired') })
    ).rejects.toBe('expired')
    expect(handler).not.toHaveBeenCalled()
  })

  it('fails a handler that finishes after its deadline without affecting other tasks', async () => {
    registerTaskHandler('test-late-task', async ({ controller }) => {
      controller?.abort('expired')
      await Promise.resolve()
      return getCurrentTaskExecution()?.signal?.aborted
    })
    const controller = new AbortController()

    const [late, other] = await Promise.allSettled([
      executeRegisteredTask('test-late-task', { controller }, { signal: controller.signal }),
      executeRegisteredTask('test-late-task', {}, { signal: new AbortController().signal })
    ])

    expect(late).toEqual({ status: 'rejected', reason: 'expired' })
    expect(other).toEqual({ status: 'fulfilled', value: false })
  })
})
