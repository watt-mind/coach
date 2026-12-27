// @vitest-environment nuxt
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { it, expect, vi } from 'vitest'
import { useScoreExplanationResults } from '../../../../app/composables/useScoreExplanationResults'

const { onTaskFailed, add } = vi.hoisted(() => ({ onTaskFailed: vi.fn(), add: vi.fn() }))
mockNuxtImport('useUserRunsState', () => () => ({ onTaskCompleted: vi.fn(), onTaskFailed }))
mockNuxtImport('useToast', () => () => ({ add }))
vi.mock('@tolgee/vue', () => ({ useTranslate: () => ({ t: { value: (key: string) => key } }) }))

it.each([0, 5])('refreshes after a failure with %i explanations saved', async (generated) => {
  vi.clearAllMocks()
  const handlers = { refresh: vi.fn(), ready: vi.fn(), failed: vi.fn() }
  useScoreExplanationResults(handlers)
  const [task, failed] = onTaskFailed.mock.calls[0]!
  expect(task).toBe('generate-score-explanations')
  await failed({ output: { success: false, generated, failed: 2 } })
  expect(handlers.refresh).toHaveBeenCalledOnce()
  expect(handlers.ready).not.toHaveBeenCalled()
  if (generated) {
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({ color: 'warning', title: 'toast_insights_partial' })
    )
    expect(handlers.failed).not.toHaveBeenCalled()
  } else {
    expect(handlers.failed).toHaveBeenCalledOnce()
    expect(add).not.toHaveBeenCalled()
  }
})

it('refreshes after cancellation or timeout', async () => {
  onTaskFailed.mockClear()
  const handlers = { refresh: vi.fn(), ready: vi.fn(), failed: vi.fn() }
  useScoreExplanationResults(handlers)
  const [, failure, options] = onTaskFailed.mock.calls[0]!
  expect(options?.statuses).toEqual(expect.arrayContaining(['CANCELED', 'TIMED_OUT', 'FAILED']))
  await failure({ status: 'CANCELED' })
  expect(handlers.refresh).toHaveBeenCalledOnce()
})
