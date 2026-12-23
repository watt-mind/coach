import { beforeAll, describe, expect, it, vi } from 'vitest'
import * as Sentry from '@sentry/node'

const { onFailure } = vi.hoisted(() => ({ onFailure: vi.fn() }))

vi.mock('@trigger.dev/sdk/v3', () => ({ tasks: { onFailure } }))
vi.mock('@sentry/node', () => ({ init: vi.fn(), captureException: vi.fn() }))
vi.mock('../../../server/utils/structure-generation-run-lifecycle', () => ({
  failStructureGenerationTaskFromPayload: vi.fn()
}))

describe('task failure report (CW-614)', () => {
  let failureHandler: (event: object) => Promise<void>

  beforeAll(async () => {
    vi.stubEnv('SENTRY_ENABLED', 'true')
    vi.stubEnv('SENTRY_DSN', 'https://key@sentry.example/1')
    await import('../../../trigger/init')
    // Vitest clears mock calls before each test, so keep the handler itself.
    failureHandler = onFailure.mock.calls[0]![0]
  })

  const report = async (error: Error) => {
    vi.mocked(Sentry.captureException).mockClear()
    await failureHandler({ payload: {}, error, ctx: { run: {} } })
    return vi.mocked(Sentry.captureException).mock.calls[0]![1] as { tags?: object }
  }

  it('tags the Gemini error class', async () => {
    const error = Object.assign(new Error('boom'), { geminiErrorType: 'connect_timeout' })

    expect((await report(error)).tags).toEqual({ gemini_error_type: 'connect_timeout' })
  })

  it('adds no tag for other errors', async () => {
    expect((await report(new Error('boom'))).tags).toBeUndefined()
  })
})
