import { describe, it, expect } from 'vitest'
import {
  buildWorkoutSummary,
  buildConciseWorkoutSummary,
  loadFlatFileMock,
  classifyLlmError,
  LLM_MAX_RETRIES,
  LLM_CONNECT_TIMEOUT_MS,
  LLM_REQUEST_TIMEOUT_MS
} from '../../../../server/utils/llm'

describe('Gemini Utility & Prompt Formatters', () => {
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
describe('classifyLlmError (CW-328)', () => {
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
    const result = classifyLlmError(buildIncidentError())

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
    expect(classifyLlmError(incident).type).not.toBe('api_error')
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
      label: 'unrecognised failure',
      error: err('Error', 'something odd happened'),
      expected: 'api_error',
      transient: false
    }
  ]

  it.each(cases)('classifies $label as $expected', ({ error, expected, transient }) => {
    const result = classifyLlmError(error)
    expect(result.type).toBe(expected)
    expect(result.transient).toBe(transient)
  })

  it('treats exactly the upstream/infrastructure classes as transient', () => {
    // `transient` is what a future caller would branch on to decide "worth waiting out".
    // Getting this set wrong is how a permanent schema bug becomes an infinite retry.
    const transientTypes = cases
      .concat([{ label: 'incident', error: buildIncidentError(), expected: '', transient: true }])
      .filter((c) => classifyLlmError(c.error).transient)
      .map((c) => classifyLlmError(c.error).type)

    expect(new Set(transientTypes)).toEqual(
      new Set(['connect_timeout', 'timeout', 'network', 'rate_limit', 'server_error'])
    )
  })

  it('reports the HTTP status when the call reached the API', () => {
    expect(classifyLlmError(err('AI_APICallError', 'nope', { statusCode: 429 })).statusCode).toBe(
      429
    )
    // A transport failure never reached the API, so there is no status to report.
    expect(classifyLlmError(buildIncidentError()).statusCode).toBeUndefined()
  })

  it('lets structured signals win over message text', () => {
    // A 429 whose message happens to mention a timeout must not be classified as one:
    // rate limiting and a dead network want completely different responses.
    const ambiguous = err('AI_APICallError', 'Rate limit exceeded after request timeout', {
      statusCode: 429
    })
    expect(classifyLlmError(ambiguous).type).toBe('rate_limit')
  })

  it('survives malformed, cyclic and empty inputs', () => {
    expect(classifyLlmError(null).type).toBe('api_error')
    expect(classifyLlmError(undefined).type).toBe('api_error')
    expect(classifyLlmError('a string').type).toBe('api_error')

    // A self-referential cause must terminate rather than hang the worker.
    const cyclic: any = err('Error', 'loop')
    cyclic.cause = cyclic
    expect(classifyLlmError(cyclic).type).toBe('api_error')
  })
})

describe('LLM call policy (CW-328)', () => {
  async function readLlmSource(): Promise<string> {
    const fs = await import('node:fs')
    return fs.readFileSync(new URL('../../../../server/utils/llm.ts', import.meta.url), 'utf-8')
  }

  it('keeps the request budget below the standard Trigger.dev maxDuration', () => {
    // 300s is the maxDuration most tasks declare. Timing out first is what produces a
    // classified error and an LlmUsage row instead of the platform killing the run.
    expect(LLM_REQUEST_TIMEOUT_MS).toBeLessThan(300_000)
    expect(LLM_CONNECT_TIMEOUT_MS).toBeLessThan(LLM_REQUEST_TIMEOUT_MS)
    expect(LLM_MAX_RETRIES).toBeGreaterThan(0)
  })

  /**
   * Ollama Cloud does not support structured outputs, so schema-enforced generation had
   * to be replaced with prompt + parse + validate. `generateObject` is exactly the call
   * that relied on the provider honouring a JSON Schema, so its absence is the guard
   * that the regression cannot quietly come back with a model ID change.
   */
  it('does not rely on provider-side structured outputs', async () => {
    const source = await readLlmSource()

    expect(source).not.toMatch(/\bgenerateObject\(/)
    expect(source).toContain('StructuredOutputError')
    // Validation happens in-process — Ajv against a JSON Schema, or Zod at call sites
    // that already own one.
    expect(source).toContain("from 'ajv'")
    expect(source).toContain('generateValidatedObject')
  })

  /** The structured-analysis function body, so assertions are about the call itself. */
  async function readStructuredAnalysisCall(): Promise<string> {
    const source = await readLlmSource()
    const body = source.match(/export async function generateStructuredAnalysis[\s\S]*?\n}\n/)
    expect(body).not.toBeNull()
    return body![0]
  }

  it('applies the deliberate retry and timeout defaults rather than inline literals', async () => {
    const call = await readStructuredAnalysisCall()

    expect(call).toContain('LLM_MAX_RETRIES')
    expect(call).toContain('LLM_REQUEST_TIMEOUT_MS')
    // generateText supports `timeout` (generateObject did not), so the budget is
    // enforced by the SDK rather than the abortSignal workaround it needed before.
    expect(call).toContain('timeout: { totalMs:')
  })
})
