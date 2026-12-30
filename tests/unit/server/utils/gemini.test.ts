import { athleteWeek } from '../../fixtures/athlete-week'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  generateCoachAnalysis,
  generateStructuredAnalysis,
  buildMetricsSummary,
  buildWorkoutSummary,
  buildConciseWorkoutSummary,
  loadFlatFileMock,
  classifyGeminiError,
  GEMINI_MAX_RETRIES,
  GEMINI_CONNECT_TIMEOUT_MS,
  GEMINI_REQUEST_TIMEOUT_MS,
  withoutNulCharacters
} from '../../../../server/utils/gemini'
import { executeRegisteredTask, registerTaskHandler } from '../../../../server/utils/task-registry'

const { generateText, generateObject, logUsage } = vi.hoisted(() => ({
  generateText: vi.fn(),
  generateObject: vi.fn(),
  logUsage: vi.fn()
}))
vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  generateText,
  generateObject
}))
vi.mock('../../../../server/utils/db', () => ({
  prisma: { llmUsage: { create: logUsage } }
}))
vi.mock('../../../../server/utils/ai-operation-settings', () => ({
  getLlmOperationSettings: async () => ({
    modelId: 'gemini-test',
    thinkingLevel: 'low',
    thinkingBudget: 0
  })
}))

describe('Gemini Utility & Prompt Formatters', () => {
  it('uses the available provider load when zero is unedited', () => {
    const ride = { ...athleteWeek.ride, manuallyEditedFields: [], trainingLoad: null, hrLoad: 48 }
    expect(buildWorkoutSummary([ride])).toContain('**TSS**: 48')
    expect(buildConciseWorkoutSummary([{ ...ride, hrLoad: null }])).toContain('TRIMP: 93')
  })
  it('keeps manual zero load in both summaries and leaves a missing comparison unknown', () => {
    const { ride, timezone } = athleteWeek
    expect(buildWorkoutSummary([ride], timezone)).toContain('**TSS**: 0')
    expect(buildConciseWorkoutSummary([ride], timezone)).toContain('TSS: 0')
    const missing = {
      ...ride,
      tss: null,
      trainingLoad: null,
      trimp: null,
      plannedWorkout: { title: 'Tempo', tss: 60 }
    }
    expect(buildWorkoutSummary([missing], timezone)).not.toContain('Actual: 0, -60')
  })

  it('omits a retracted night from report inputs', () => {
    expect(buildMetricsSummary([{ date: new Date(), sleepHours: 0, sleepSecs: 0 }])).not.toContain(
      'Sleep'
    )
  })

  it('includes sleep stored in seconds in reports', () => {
    const summary = buildMetricsSummary([
      { date: new Date(athleteWeek.sunday), sleepHours: null, sleepSecs: 27000 }
    ])
    expect(summary).toContain('Sleep 7.5h')
    expect(summary).not.toContain('undefined')
  })

  it('writes run cadence in steps per minute in buildWorkoutSummary', () => {
    const workout = { date: new Date('2026-03-10T10:00:00Z'), durationSec: 3600 }
    const summary = buildWorkoutSummary(
      [
        { ...workout, type: 'Run', averageCadence: 83 },
        { ...workout, type: 'Ride', averageCadence: 88 }
      ],
      'UTC'
    )

    expect(summary).toContain('- **Average Cadence**: 166 spm')
    expect(summary).toContain('- **Average Cadence**: 88 rpm')
  })

  it('does not double the steps of a walk-heavy Garmin run', () => {
    const run = { date: new Date('2026-03-10T10:00:00Z'), durationSec: 3600, type: 'Run' }
    const summary = buildWorkoutSummary(
      [
        { ...run, source: 'garmin', averageCadence: 110 },
        { ...run, source: 'garmin', averageCadence: 85, maxCadence: 110 }
      ],
      'UTC'
    )
    expect(summary).toContain('- **Average Cadence**: 110 spm')
    // Made from the file alone, which counts one foot
    expect(summary).toContain('- **Average Cadence**: 170 spm\n- **Max Cadence**: 220 spm')
  })

  it('leaves out what an outdated analysis says about a workout', () => {
    const workout = {
      date: new Date('2026-03-10T10:00:00Z'),
      durationSec: 3600,
      type: 'Ride',
      aiAnalysisJson: { strengths: ['Steady two hour ride'], scores: { overall: 8 } }
    }
    const summary = (state: object) => buildWorkoutSummary([{ ...workout, ...state }], 'UTC')

    expect(summary({ aiAnalysisStatus: 'COMPLETED', overallScore: 8 })).toContain('two hour ride')
    expect(summary({ aiAnalysisStatus: 'OUTDATED' })).not.toContain('two hour ride')
    // A new attempt failed after the edit
    expect(summary({ aiAnalysisStatus: 'FAILED' })).not.toContain('two hour ride')
  })

  it('formats workout summaries correctly in buildWorkoutSummary', () => {
    const mockWorkouts = [
      {
        id: 'w1',
        title: 'Tempo Ride',
        type: 'Ride',
        date: new Date('2026-03-10T10:00:00Z'),
        durationSec: 3600,
        tss: 65,
        averageHr: 145,
        maxHr: 168,
        averagePower: 210,
        maxPower: 350,
        distanceMeters: 40000
      }
    ]

    const summary = buildWorkoutSummary(mockWorkouts, 'UTC')

    expect(summary).toContain('Workout 1: Tempo Ride')
    expect(summary).toContain('- **Type**: Ride')
    expect(summary).toContain('- **Duration**: 60 minutes')
    expect(summary).toContain('- **TSS**: 65')
    expect(summary).toContain('- **Average HR**: 145 bpm')
    expect(summary).toContain('- **Distance**: 40.00 km')
  })

  it('compares one leg of a triathlon with no totals of the whole race', () => {
    const plannedWorkout = {
      id: 'p1',
      type: 'Triathlon',
      title: 'Race',
      durationSec: 9000,
      tss: 200
    }
    const summaryOf = (type: string, plan: object = plannedWorkout) =>
      buildWorkoutSummary(
        [{ type, date: new Date('2026-03-10'), durationSec: 3600, tss: 60, plannedWorkout: plan }],
        'UTC'
      )
    expect(summaryOf('Ride')).toContain('- Only one leg of this plan')
    expect(summaryOf('Ride')).not.toContain('150m (Actual')
    expect(summaryOf('Ride')).not.toContain('200 (Actual')
    expect(summaryOf('Ride', { ...plannedWorkout, type: 'Ride' })).toContain('150m (Actual')
  })

  it('states no load difference for a workout without a measured load', () => {
    const summaryOf = (load: object) =>
      buildWorkoutSummary([
        {
          date: new Date('2026-03-10'),
          durationSec: 3600,
          type: 'Run',
          plannedWorkout: { title: 'Run', type: 'Run', tss: 60 },
          ...load
        }
      ])
    expect(summaryOf({})).toContain('- **TSS**: 60 (Actual: not measured)')
    expect(summaryOf({ tss: 0 })).toContain('- **TSS**: 60 (Actual: 0, -60)')
    expect(summaryOf({ trimp: 70 })).toContain('- **TSS**: 60 (Actual: 70 TRIMP)')
  })

  it('lists calories burned apart from mechanical work', () => {
    const summary = buildWorkoutSummary([
      { title: 'Run', date: new Date('2026-03-10'), durationSec: 60, calories: 500 }
    ])

    expect(summary).toContain('- **Calories Burned**: 500 kcal')
    expect(summary).not.toContain('Mechanical Work')
  })

  it('formats workout distance in miles when the athlete prefers Miles', () => {
    const mockWorkouts = [
      {
        id: 'w2',
        title: 'Long Run',
        type: 'Run',
        date: new Date('2026-03-10T10:00:00Z'),
        durationSec: 3600,
        distanceMeters: 16093.44
      }
    ]

    const summary = buildWorkoutSummary(mockWorkouts, 'UTC', 'Miles')

    expect(summary).toContain('- **Distance**: 10.00 mi')
    expect(summary).toContain('- **Avg Speed**: 10.0 mph')
    expect(summary).not.toContain('km')
  })

  it('builds concise workout summaries for AI prompts', () => {
    const mockWorkouts = [
      {
        title: 'Interval Run',
        type: 'Run',
        date: new Date('2026-03-09T08:00:00Z'),
        durationSec: 2700,
        tss: 50
      }
    ]

    const concise = buildConciseWorkoutSummary(mockWorkouts, 'UTC')

    expect(concise).toContain('Run - Interval Run')
    expect(concise).toContain('45m')
    expect(concise).toContain('TSS: 50')
  })

  it('dates concise summaries by the local day of the athlete (CW-1361)', () => {
    const evening = {
      title: 'Evening Ride',
      type: 'Ride',
      date: new Date('2026-03-10T01:00:00Z'),
      durationSec: 3600
    }

    expect(buildConciseWorkoutSummary([evening], 'America/New_York')).toContain('1. Mar 9:')
    expect(buildConciseWorkoutSummary([evening])).toContain('1. Mar 10:')
  })

  it('loads flat file mocks with fallback mechanism', () => {
    const mockData = loadFlatFileMock('unknown_operation_xyz')
    expect(mockData).toBeDefined()
  })
})

/**
 * CW-328. On 2026-08-02 a ~90 minute upstream incident produced 12
 * `ConnectTimeoutError`s across four background tasks, all funnelling through
 * `generateStructuredAnalysis`. Every failure was logged as `errorType: 'api_error'`
 * with an identical console line, so a transport outage was indistinguishable from a
 * bad schema or a safety block — which is why one incident was triaged as four
 * separate tickets (CW-329/330/331 were later closed as duplicates).
 *
 * These tests pin the classification. Against the pre-fix code every case below that
 * expects something other than `'api_error'` fails, because `'api_error'` was the only
 * value the old code could produce.
 */
describe('classifyGeminiError (CW-328)', () => {
  /** Build an error with a specific `name`, plus any extra own properties. */
  function err(name: string, message: string, extra: Record<string, any> = {}) {
    const e: any = new Error(message)
    e.name = name
    Object.assign(e, extra)
    return e
  }

  /**
   * The exact 2026-08-02 wrapping. This nesting is the whole reason the incident was
   * unreadable: the decisive error sits three levels down, so anything that inspects
   * only the outermost error sees `AI_RetryError` and learns nothing about the cause.
   */
  function buildIncidentError() {
    const connect = err('ConnectTimeoutError', 'Connect Timeout Error', {
      code: 'UND_ERR_CONNECT_TIMEOUT'
    })
    const apiCall = err('AI_APICallError', 'Cannot connect to API', {
      cause: connect,
      url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-flash'
    })
    return err('AI_RetryError', 'Failed after 4 attempts. Last error: Cannot connect to API', {
      lastError: apiCall,
      errors: [apiCall, apiCall, apiCall, apiCall]
    })
  }

  it('unwraps the 2026-08-02 incident error to connect_timeout', () => {
    const result = classifyGeminiError(buildIncidentError())

    expect(result.type).toBe('connect_timeout')
    expect(result.transient).toBe(true)
    // Surfacing the attempt count is what makes "we already retried 4 times" visible
    // in the log line instead of buried in the AI SDK's message.
    expect(result.attempts).toBe(4)
  })

  it('does not stop at the outermost error when classifying', () => {
    // Guards the actual regression: reading only `error.name` yields 'AI_RetryError',
    // which carries no cause information and would fall through to 'api_error'.
    const incident = buildIncidentError()
    expect(incident.name).toBe('AI_RetryError')
    expect(classifyGeminiError(incident).type).not.toBe('api_error')
  })

  const cases: Array<{
    label: string
    error: any
    expected: string
    transient: boolean
  }> = [
    {
      label: 'bare undici connect timeout',
      error: err('ConnectTimeoutError', 'Connect Timeout Error', {
        code: 'UND_ERR_CONNECT_TIMEOUT'
      }),
      expected: 'connect_timeout',
      transient: true
    },
    {
      label: 'AbortSignal.timeout firing (our own request budget)',
      error: err('TimeoutError', 'The operation was aborted due to timeout'),
      expected: 'timeout',
      transient: true
    },
    {
      label: 'undici headers timeout',
      error: err('HeadersTimeoutError', 'Headers Timeout Error', {
        code: 'UND_ERR_HEADERS_TIMEOUT'
      }),
      expected: 'timeout',
      transient: true
    },
    {
      label: 'DNS failure wrapped in fetch failed',
      error: err('TypeError', 'fetch failed', {
        cause: err('Error', 'getaddrinfo ENOTFOUND generativelanguage.googleapis.com', {
          code: 'ENOTFOUND'
        })
      }),
      expected: 'network',
      transient: true
    },
    {
      label: 'socket reset',
      error: err('Error', 'read ECONNRESET', { code: 'ECONNRESET' }),
      expected: 'network',
      transient: true
    },
    {
      label: 'model returned no object',
      error: err('AI_NoObjectGeneratedError', 'No object generated: response did not match schema'),
      expected: 'schema_validation',
      transient: false
    },
    {
      label: 'schema type validation failure',
      error: err('AI_TypeValidationError', 'Type validation failed at path .sections[0].status'),
      expected: 'schema_validation',
      transient: false
    },
    {
      label: 'malformed JSON from the model',
      error: err('AI_JSONParseError', 'JSON parsing failed: Unexpected end of JSON input'),
      expected: 'schema_validation',
      transient: false
    },
    {
      label: 'HTTP 429',
      error: err('AI_APICallError', 'Too Many Requests', { statusCode: 429 }),
      expected: 'rate_limit',
      transient: true
    },
    {
      label: 'quota message with no status code',
      error: err('Error', 'You exceeded your current quota, please check your plan'),
      expected: 'rate_limit',
      transient: true
    },
    {
      label: 'HTTP 403',
      error: err('AI_APICallError', 'Forbidden', { statusCode: 403 }),
      expected: 'auth',
      transient: false
    },
    {
      label: 'missing API key',
      error: err('AI_LoadAPIKeyError', 'Google Generative AI API key is missing'),
      expected: 'auth',
      transient: false
    },
    {
      label: 'upstream 503',
      error: err('AI_APICallError', 'Service Unavailable', { statusCode: 503 }),
      expected: 'server_error',
      transient: true
    },
    {
      label: 'the bare Gemini 400',
      error: err('AI_APICallError', 'Request contains an invalid argument.', { statusCode: 400 }),
      expected: 'invalid_request',
      transient: false
    },
    {
      label: 'safety block reported as a generation failure',
      error: err('AI_NoObjectGeneratedError', 'Response was blocked by safety filters'),
      expected: 'content_filter',
      transient: false
    },
    {
      label: 'blocked prompt reported as an empty answer',
      error: err(
        'AI_NoObjectGeneratedError',
        'No object generated: could not parse the response.',
        {
          finishReason: 'content-filter'
        }
      ),
      expected: 'content_filter',
      transient: false
    },
    {
      label: 'unrecognised failure',
      error: err('Error', 'something odd happened'),
      expected: 'api_error',
      transient: false
    }
  ]

  it.each(cases)('classifies $label as $expected', ({ error, expected, transient }) => {
    const result = classifyGeminiError(error)
    expect(result.type).toBe(expected)
    expect(result.transient).toBe(transient)
  })

  it('treats exactly the upstream/infrastructure classes as transient', () => {
    // `transient` is what a future caller would branch on to decide "worth waiting out".
    // Getting this set wrong is how a permanent schema bug becomes an infinite retry.
    const transientTypes = cases
      .concat([{ label: 'incident', error: buildIncidentError(), expected: '', transient: true }])
      .filter((c) => classifyGeminiError(c.error).transient)
      .map((c) => classifyGeminiError(c.error).type)

    expect(new Set(transientTypes)).toEqual(
      new Set(['connect_timeout', 'timeout', 'network', 'rate_limit', 'server_error'])
    )
  })

  it('reports the HTTP status when the call reached the API', () => {
    expect(
      classifyGeminiError(err('AI_APICallError', 'nope', { statusCode: 429 })).statusCode
    ).toBe(429)
    // A transport failure never reached the API, so there is no status to report.
    expect(classifyGeminiError(buildIncidentError()).statusCode).toBeUndefined()
  })

  it('lets structured signals win over message text', () => {
    // A 429 whose message happens to mention a timeout must not be classified as one:
    // rate limiting and a dead network want completely different responses.
    const ambiguous = err('AI_APICallError', 'Rate limit exceeded after request timeout', {
      statusCode: 429
    })
    expect(classifyGeminiError(ambiguous).type).toBe('rate_limit')
  })

  it('survives malformed, cyclic and empty inputs', () => {
    expect(classifyGeminiError(null).type).toBe('api_error')
    expect(classifyGeminiError(undefined).type).toBe('api_error')
    expect(classifyGeminiError('a string').type).toBe('api_error')

    // A self-referential cause must terminate rather than hang the worker.
    const cyclic: any = err('Error', 'loop')
    cyclic.cause = cyclic
    expect(classifyGeminiError(cyclic).type).toBe('api_error')
  })
})

describe('Gemini call policy (CW-328)', () => {
  async function readGeminiSource(): Promise<string> {
    const fs = await import('node:fs')
    return fs.readFileSync(new URL('../../../../server/utils/gemini.ts', import.meta.url), 'utf-8')
  }

  it('keeps the request budget below the standard Trigger.dev maxDuration', () => {
    // 300s is the maxDuration most tasks declare. Timing out first is what produces a
    // classified error and an LlmUsage row instead of the platform killing the run.
    expect(GEMINI_REQUEST_TIMEOUT_MS).toBeLessThan(300_000)
    expect(GEMINI_CONNECT_TIMEOUT_MS).toBeLessThan(GEMINI_REQUEST_TIMEOUT_MS)
    expect(GEMINI_MAX_RETRIES).toBeGreaterThan(0)
  })

  /**
   * The latent bug this ticket uncovered, and the more serious half of it.
   *
   * `generateObject` is typed `Omit<RequestOptions, 'timeout'>` — unlike `generateText`
   * it accepts no `timeout` option at all. The previous
   * `...(timeoutMs ? { timeout: { totalMs } } : {})` compiled only because a conditional
   * spread skips excess-property checking, and was discarded at runtime, so every caller
   * passing `timeoutMs` (45s, 60s and 20s budgets) was in fact unbounded.
   *
   * `tsc` now catches a plainly-written `timeout:` property, but NOT one hidden inside a
   * conditional spread — which is exactly how the original slipped in. Hence a source
   * assertion, matching the approach already used in workout-analysis-prompt.test.ts.
   */
  /** The `generateObject({ ... })` call, with `//` comments stripped so prose about the
   *  discarded `timeout` option cannot satisfy or defeat an assertion about the code. */
  async function readGenerateObjectCall(): Promise<string> {
    const source = await readGeminiSource()
    const call = source.match(/await generateObject\(\{[\s\S]*?\n {4}\}\)/)
    expect(call).not.toBeNull()
    return call![0].replace(/^\s*\/\/.*$/gm, '')
  }

  it('bounds generateObject with abortSignal, never the timeout option it discards', async () => {
    const call = await readGenerateObjectCall()

    expect(call).toContain('abortSignal')
    expect(call).not.toMatch(/\btimeout\s*:/)
  })

  it('applies the deliberate defaults rather than inline literals', async () => {
    const call = await readGenerateObjectCall()

    expect(call).toContain('GEMINI_MAX_RETRIES')
    expect(call).toContain('GEMINI_REQUEST_TIMEOUT_MS')
  })
})

describe.each([
  [
    'generateCoachAnalysis',
    generateText,
    (tracking?: any) => generateCoachAnalysis('Prompt', 'flash', tracking)
  ],
  [
    'generateStructuredAnalysis',
    generateObject,
    (tracking?: any) => generateStructuredAnalysis('Prompt', {}, 'flash', tracking)
  ]
])('%s inside a background task', (name, provider, generate) => {
  const answer = { text: 'answer', object: { answer: true }, usage: {} }
  const saveResult = vi.fn()
  const taskId = `test-${name}`
  registerTaskHandler(taskId, async () => {
    saveResult(await generate({ operation: 'test' }))
  })

  beforeEach(() => {
    vi.clearAllMocks()
    logUsage.mockResolvedValue({ id: 'usage-1' })
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('returns the answer when the task is within its deadline', async () => {
    provider.mockResolvedValue(answer)

    await executeRegisteredTask(taskId, {}, { signal: new AbortController().signal })

    expect(saveResult).toHaveBeenCalledTimes(1)
  })

  it('passes the deadline to the provider and discards an answer that comes later', async () => {
    let answerLate = (_answer: any) => {}
    provider.mockReturnValue(new Promise((resolve) => (answerLate = resolve)))
    const controller = new AbortController()

    const run = executeRegisteredTask(taskId, {}, { signal: controller.signal })
    await vi.waitFor(() => expect(provider).toHaveBeenCalled())
    const { abortSignal } = provider.mock.calls[0]![0]
    expect(abortSignal.aborted).toBe(false)

    controller.abort(new DOMException('Too late', 'TimeoutError'))
    expect(abortSignal.aborted).toBe(true)
    answerLate(answer)

    await expect(run).rejects.toThrow('Too late')
    expect(saveResult).not.toHaveBeenCalled()
    expect(logUsage).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ success: false, errorType: 'timeout' })
      })
    )
  })

  it('does not call the provider when the deadline passed before the call', async () => {
    const controller = new AbortController()
    registerTaskHandler(`${taskId}-expired`, async () => {
      controller.abort(new Error('Too late'))
      saveResult(await generate())
    })

    await expect(
      executeRegisteredTask(`${taskId}-expired`, {}, { signal: controller.signal })
    ).rejects.toThrow('Too late')
    expect(provider).not.toHaveBeenCalled()
  })

  it('keeps its own time limit without a task', async () => {
    provider.mockResolvedValue(answer)

    await generate({ operation: 'test', timeoutMs: 10 })

    const { abortSignal, timeout } = provider.mock.calls[0]![0]
    if (timeout) {
      expect({ abortSignal, timeout }).toEqual({ abortSignal: undefined, timeout: { totalMs: 10 } })
    } else {
      await vi.waitFor(() => expect(abortSignal.aborted).toBe(true))
    }
  })
})

it('uses moving time and corrected distance for speed in reports', () => {
  const { ride, timezone } = athleteWeek
  expect(buildWorkoutSummary([{ ...ride, averageSpeed: 5 }], timezone)).toContain(
    '**Avg Speed**: 22.4 km/h'
  )
})

it('drops NUL characters from an answer, which Postgres would refuse', () => {
  const answer = {
    title: 'Rest\u0000 day',
    sections: [{ text: '\u0000HRV', score: 7, note: null }]
  }
  expect(withoutNulCharacters(answer)).toEqual({
    title: 'Rest day',
    sections: [{ text: 'HRV', score: 7, note: null }]
  })
})
