import fs from 'node:fs'
import path from 'node:path'
import { prisma } from './db'
import { formatUserDate, formatDateUTC } from './date'
import { generateText } from 'ai'
import Ajv, { type ValidateFunction } from 'ajv'
import { zodToJsonSchema } from 'zod-to-json-schema'
import type { ZodTypeAny, output as ZodOutput } from 'zod/v3'
import {
  getMoodLabel,
  getStressLabel,
  getFatigueLabel,
  getSorenessLabel,
  getMotivationLabel,
  getHydrationLabel,
  getInjuryLabel,
  normalizeStressScore
} from './wellness'
import { formatPromptDistance } from './ai-prompt-format'
import { metresPerSecondToKmh } from '../../shared/units'

import type { AiModelTier } from './ai-config'
import { calculateLlmCost, resolveModelId } from './ai-config'
import { getLlmOperationSettings } from './ai-operation-settings'
import { buildWorkoutAnalysisFactsV2 } from './workout-analysis-facts'
import { getOllamaModel, OLLAMA_PROVIDER_NAME } from './ai-provider'

/**
 * Log LLM usage to database for cost tracking and analysis.
 *
 * `provider` is the inference provider name (`ollama`); historical rows keep whatever
 * they were written with, so dashboards still attribute Gemini-era spend correctly.
 */
async function logLlmUsage(params: {
  userId?: string
  model: string
  modelType: AiModelTier
  operation: string
  entityType?: string
  entityId?: string
  promptTokens?: number
  completionTokens?: number
  cachedTokens?: number
  reasoningTokens?: number
  totalTokens?: number
  estimatedCost?: number
  durationMs: number
  retryCount: number
  success: boolean
  errorType?: string
  errorMessage?: string
  promptPreview?: string
  responsePreview?: string
  promptFull?: string
  responseFull?: string
  counted?: boolean
}): Promise<string | undefined> {
  try {
    const usage = await prisma.llmUsage.create({
      data: {
        userId: params.userId,
        provider: OLLAMA_PROVIDER_NAME,
        model: params.model,
        modelType: params.modelType,
        operation: params.operation,
        entityType: params.entityType,
        entityId: params.entityId,
        promptTokens: params.promptTokens,
        completionTokens: params.completionTokens,
        cachedTokens: params.cachedTokens || 0,
        reasoningTokens: params.reasoningTokens || 0,
        totalTokens: params.totalTokens,
        estimatedCost: params.estimatedCost,
        durationMs: params.durationMs,
        retryCount: params.retryCount,
        success: params.success,
        errorType: params.errorType,
        errorMessage: params.errorMessage,
        promptPreview: params.promptPreview,
        responsePreview: params.responsePreview,
        promptFull: params.promptFull,
        responseFull: params.responseFull,
        counted: params.counted ?? true
      }
    })
    return usage.id
  } catch (error) {
    // Don't let logging errors break the main flow
    console.error('[LLM] Failed to log LLM usage:', error)
    return undefined
  }
}

/**
 * Extract preview text (first 500 chars) for debugging
 */
function getPreview(text: string, maxLength: number = 500): string {
  if (text.length <= maxLength) return text
  return text.substring(0, maxLength) + '...'
}

type AiSdkUsage = {
  inputTokens?: number
  outputTokens?: number
  inputTokenDetails?: { cacheReadTokens?: number }
  outputTokenDetails?: { reasoningTokens?: number }
}

function normalizeAiSdkUsage(usage?: AiSdkUsage) {
  return {
    inputTokens: usage?.inputTokens ?? 0,
    outputTokens: usage?.outputTokens ?? 0,
    cachedTokens: usage?.inputTokenDetails?.cacheReadTokens ?? 0,
    reasoningTokens: usage?.outputTokenDetails?.reasoningTokens ?? 0
  }
}

/* -------------------------------------------------------------------------- *
 * Deliberate Ollama call policy (formerly CW-328's Gemini policy)
 *
 * The failure modes moved, the reasoning did not. Ollama Cloud is a single upstream
 * (`ollama.com`) for every analysis, chat turn and background task, so a bad minute
 * there becomes a fleet-wide incident. The values below are *chosen*.
 *
 * Where retries live. There are already two layers around every call in this file:
 *   1. the AI SDK's in-process retry (`maxRetries` below), and
 *   2. Trigger.dev's task-level retry (`trigger.config.ts`: maxAttempts 3,
 *      backoff 1s -> 10s), which re-runs the whole task.
 * This module deliberately does NOT add a third. `generateStructuredAnalysis` is
 * shared by ~45 call sites including synchronous HTTP handlers, so a long backoff here
 * would hang user-facing requests. Riding out a multi-minute outage is the task
 * scheduler's job, not this function's.
 * -------------------------------------------------------------------------- */

/**
 * In-process attempts per call = 1 + LLM_MAX_RETRIES.
 *
 * Kept at 3 (4 attempts). The classes a short retry actually rescues are 429/quota and
 * transient 5xx, where it is much cheaper than rebuilding the prompt and re-running the
 * whole task.
 */
export const LLM_MAX_RETRIES = 3

/**
 * Connect (TCP+TLS establishment) timeout, in ms.
 *
 * 10s — undici's default. Failing to establish a connection to ollama.com within 10s
 * means the network path is down rather than slow. Like its Gemini-era predecessor this
 * constant is documentation, not enforcement: pinning it requires passing an undici
 * `Agent` dispatcher, and undici is not a direct dependency here.
 */
export const LLM_CONNECT_TIMEOUT_MS = 10_000

/**
 * Overall per-call timeout, in ms.
 *
 * 240s sits deliberately below Trigger.dev's 300s `maxDuration` for most tasks, so a
 * stuck socket fails with a logged, classified `timeout` and a usage row instead of a
 * killed run. Callers needing a tighter bound pass `timeoutMs`.
 *
 * Note: Ollama reasoning models can be slow on large prompts. This bounds a stuck
 * connection, it does not pace the model.
 */
export const LLM_REQUEST_TIMEOUT_MS = 240_000

/**
 * Failure classes for an LLM call.
 *
 * `transient` classes are upstream/infrastructure and are expected to clear on their
 * own; the rest indicate our prompt, our schema, or the model's output and will not
 * improve by retrying.
 */
export type LlmErrorType =
  /** TCP+TLS to the API never established (undici UND_ERR_CONNECT_TIMEOUT). Transient. */
  | 'connect_timeout'
  /** Connection established but the call exceeded its time budget, or was aborted. Transient. */
  | 'timeout'
  /** DNS / socket / reset / `fetch failed`. Transient. */
  | 'network'
  /** 429 or quota exhaustion. Transient. */
  | 'rate_limit'
  /** Upstream 5xx. Transient. */
  | 'server_error'
  /** 401/403, missing or rejected API key. Not transient — a config problem. */
  | 'auth'
  /** 404: the requested model does not exist or is not available to this key. Not transient. */
  | 'model_not_found'
  /** 400: the request itself is malformed (prompt, schema, unsupported parameter). Not transient. */
  | 'invalid_request'
  /** Model returned no object, or output that failed schema/JSON validation. Not transient. */
  | 'schema_validation'
  /** Blocked by safety filters or another content policy. Not transient. */
  | 'content_filter'
  /** Nothing matched — inspect `errorMessage`, and consider adding a class. */
  | 'api_error'

export interface LlmErrorClassification {
  type: LlmErrorType
  /** Upstream/infrastructure fault expected to clear on its own. */
  transient: boolean
  /** HTTP status, when the call actually reached the API. */
  statusCode?: number
  /** In-process attempts the AI SDK made before giving up, when it reports them. */
  attempts?: number
  /** Low-cardinality summary safe to put in a log prefix. */
  detail: string
}

const TRANSIENT_LLM_ERROR_TYPES: ReadonlySet<LlmErrorType> = new Set<LlmErrorType>([
  'connect_timeout',
  'timeout',
  'network',
  'rate_limit',
  'server_error'
])

/**
 * Flatten an error's cause chain.
 *
 * The decisive error is usually buried: the AI SDK throws `AI_RetryError`, which holds
 * the final `APICallError` in `lastError`, which in turn wraps undici's
 * `ConnectTimeoutError` in `cause`.
 */
function collectErrorChain(error: unknown, maxDepth = 10): any[] {
  const chain: any[] = []
  let current: any = error

  while (current && typeof current === 'object' && chain.length < maxDepth) {
    chain.push(current)
    const next = current.lastError ?? current.cause
    if (!next || typeof next !== 'object' || chain.includes(next)) break
    current = next
  }

  return chain
}

/**
 * Classify an Ollama/AI SDK failure into a stable, queryable bucket.
 *
 * Matching is duck-typed on `name`/`code`/`statusCode` rather than `instanceof` so it
 * survives bundling (Trigger.dev, Nitro) duplicating the AI SDK's error classes.
 */
export function classifyLlmError(error: unknown): LlmErrorClassification {
  const chain = collectErrorChain(error)

  const names = new Set(chain.map((e) => String(e?.name ?? '')))
  const codes = new Set(chain.map((e) => String(e?.code ?? '')))
  const messages = chain.map((e) => String(e?.message ?? '')).join(' | ')
  const haystack = messages.toLowerCase()

  const statusCode = chain.find((e) => typeof e?.statusCode === 'number')?.statusCode as
    number | undefined

  // AI SDK RetryError exposes every attempt it made; fall back to parsing its message.
  const attemptsFromErrors = chain.find((e) => Array.isArray(e?.errors))?.errors?.length
  const attemptsFromMessage = messages.match(/after (\d+) attempts?/i)?.[1]
  const attempts =
    attemptsFromErrors ?? (attemptsFromMessage ? Number(attemptsFromMessage) : undefined)

  const has = (...needles: string[]) => needles.some((n) => haystack.includes(n))

  const build = (type: LlmErrorType, detail: string): LlmErrorClassification => ({
    type,
    transient: TRANSIENT_LLM_ERROR_TYPES.has(type),
    statusCode,
    attempts,
    detail
  })

  const looksLikeContentFilter = () =>
    has('safety', 'prohibited_content', 'recitation', 'content policy', 'blocked by')

  /* --- Pass 1: structured signals (error codes, class names, HTTP status).
     These are unambiguous, so they win over any message text. --- */

  // Transport. These never reached the model.
  if (codes.has('UND_ERR_CONNECT_TIMEOUT') || names.has('ConnectTimeoutError')) {
    return build('connect_timeout', `could not connect within ${LLM_CONNECT_TIMEOUT_MS}ms`)
  }

  if (
    codes.has('UND_ERR_HEADERS_TIMEOUT') ||
    codes.has('UND_ERR_BODY_TIMEOUT') ||
    codes.has('ETIMEDOUT') ||
    names.has('TimeoutError') ||
    names.has('AbortError')
  ) {
    return build('timeout', 'call exceeded its time budget')
  }

  if (
    codes.has('ENOTFOUND') ||
    codes.has('EAI_AGAIN') ||
    codes.has('ECONNREFUSED') ||
    codes.has('ECONNRESET') ||
    codes.has('EPIPE') ||
    codes.has('EHOSTUNREACH') ||
    codes.has('ENETUNREACH') ||
    codes.has('UND_ERR_SOCKET')
  ) {
    return build('network', 'network failure reaching the API')
  }

  // Model output problems. These carry no HTTP status, so they cannot collide below.
  if (names.has('StructuredOutputError')) {
    return looksLikeContentFilter()
      ? build('content_filter', 'response withheld by a content filter')
      : build('schema_validation', 'model output did not satisfy the schema')
  }

  if (
    names.has('AI_NoObjectGeneratedError') ||
    names.has('NoObjectGeneratedError') ||
    names.has('AI_TypeValidationError') ||
    names.has('TypeValidationError') ||
    names.has('AI_JSONParseError') ||
    names.has('JSONParseError')
  ) {
    return looksLikeContentFilter()
      ? build('content_filter', 'response withheld by a content filter')
      : build('schema_validation', 'model output did not satisfy the schema')
  }

  if (names.has('AI_LoadAPIKeyError') || names.has('LoadAPIKeyError')) {
    return build('auth', 'credentials rejected or missing')
  }

  // HTTP status.
  if (statusCode === 429) return build('rate_limit', 'rate limited or out of quota')
  if (statusCode === 401 || statusCode === 403) {
    return build('auth', 'credentials rejected or missing')
  }
  if (statusCode === 404) return build('model_not_found', 'model not available to this API key')
  if (typeof statusCode === 'number' && statusCode >= 500) {
    return build('server_error', `upstream returned ${statusCode}`)
  }
  if (statusCode === 400) {
    return looksLikeContentFilter()
      ? build('content_filter', 'response withheld by a content filter')
      : build('invalid_request', 'request rejected as malformed')
  }

  /* --- Pass 2: message heuristics, only once no structured signal survived the
     wrapping. Ordered most- to least-distinctive. --- */

  if (has('quota', 'rate limit', 'resource_exhausted', 'too many requests')) {
    return build('rate_limit', 'rate limited or out of quota')
  }
  if (has('api key', 'permission denied', 'unauthenticated', 'unauthorized')) {
    return build('auth', 'credentials rejected or missing')
  }
  if (has('model not found', 'model_not_found', 'unknown model', 'no such model')) {
    return build('model_not_found', 'model not available to this API key')
  }
  if (looksLikeContentFilter()) {
    return build('content_filter', 'response withheld by a content filter')
  }
  if (has('connect timeout')) {
    return build('connect_timeout', `could not connect within ${LLM_CONNECT_TIMEOUT_MS}ms`)
  }
  if (has('timed out', 'timeout', 'aborted')) {
    return build('timeout', 'call exceeded its time budget')
  }
  if (has('fetch failed', 'socket hang up', 'network error')) {
    return build('network', 'network failure reaching the API')
  }
  if (has('context length', 'context window', 'too many tokens')) {
    return build('invalid_request', 'prompt exceeded the model context window')
  }
  if (has('invalid argument', 'invalid_argument', 'does not support')) {
    return build('invalid_request', 'request rejected as malformed')
  }

  return build('api_error', 'unclassified failure')
}

/**
 * Emit a triage-shaped log line and annotate the error with its classification.
 *
 * The `[LLM][<type>]` prefix is stable and low-cardinality, so a connect timeout and a
 * schema failure are greppable apart in the Trigger.dev log viewer. Nitro-side callers
 * additionally reach Sentry Logs (`sentry.server.config.ts` registers
 * `consoleLoggingIntegration` with `enableLogs`); the Trigger worker does NOT, since
 * `trigger/init.ts` initialises Sentry with `defaultIntegrations: false`.
 *
 * The original error is rethrown unchanged by callers: dozens of call sites already
 * catch these, so this deliberately does not wrap or re-type the error, only annotate it.
 */
function reportLlmFailure(params: {
  fn: string
  error: any
  operation?: string
  modelId: string
  durationMs: number
}): LlmErrorClassification {
  const classification = classifyLlmError(params.error)

  const fields = [
    `operation=${params.operation ?? 'unknown'}`,
    `model=${params.modelId}`,
    `transient=${classification.transient}`,
    classification.statusCode !== undefined ? `status=${classification.statusCode}` : undefined,
    classification.attempts !== undefined ? `attempts=${classification.attempts}` : undefined,
    `durationMs=${params.durationMs}`
  ]
    .filter(Boolean)
    .join(' ')

  console.error(
    `[LLM][${classification.type}] ${params.fn} failed — ${classification.detail} (${fields})`,
    params.error
  )

  try {
    Object.assign(params.error, {
      llmErrorType: classification.type,
      llmErrorTransient: classification.transient,
      llmOperation: params.operation
    })
  } catch {
    // Error object frozen or a primitive — classification still reached logs and LlmUsage.
  }

  return classification
}

/**
 * Internal helper to log usage from Vercel AI SDK events
 */
async function logUsage(params: {
  userId?: string
  modelId: string
  modelType: AiModelTier
  operation: string
  entityType?: string
  entityId?: string
  prompt: string
  text?: string
  usage: {
    inputTokens: number
    outputTokens: number
    cachedTokens?: number
    reasoningTokens?: number
  }
  success: boolean
  error?: any
  /** Pre-computed classification from `reportLlmFailure`; derived from `error` if omitted. */
  errorType?: LlmErrorType
  durationMs?: number
  counted?: boolean
}) {
  const durationMs = params.durationMs || 0
  const usage = params.usage ?? {
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    reasoningTokens: 0
  }
  const reasoningTokens = usage.reasoningTokens ?? 0
  const estimatedCost = calculateLlmCost(
    params.modelId,
    params.usage.inputTokens,
    params.usage.outputTokens + reasoningTokens,
    params.usage.cachedTokens || 0
  )

  await logLlmUsage({
    userId: params.userId,
    model: params.modelId,
    modelType: params.modelType,
    operation: params.operation,
    entityType: params.entityType,
    entityId: params.entityId,
    promptTokens: params.usage.inputTokens,
    completionTokens: params.usage.outputTokens,
    cachedTokens: params.usage.cachedTokens || 0,
    reasoningTokens,
    totalTokens: params.usage.inputTokens + params.usage.outputTokens + reasoningTokens,
    estimatedCost,
    durationMs,
    retryCount: 0,
    success: params.success,
    errorType: params.error ? (params.errorType ?? classifyLlmError(params.error).type) : undefined,
    errorMessage: params.error?.message,
    promptPreview: getPreview(params.prompt),
    responsePreview: params.text ? getPreview(params.text) : undefined,
    promptFull: params.prompt,
    responseFull: params.text,
    counted: params.counted
  })
}

export interface LlmTrackingContext {
  userId?: string
  operation: string
  entityType?: string
  entityId?: string
  onUsageLogged?: (usageId: string) => void | Promise<void>
  counted?: boolean
  maxRetries?: number
  modelOverride?: string
  timeoutMs?: number
}

export async function generateCoachAnalysis(
  prompt: string,
  modelType: AiModelTier = 'flash',
  trackingContext?: LlmTrackingContext
): Promise<string> {
  const opSettings = await getLlmOperationSettings(
    trackingContext?.userId,
    trackingContext?.operation
  )
  const modelName = resolveModelId(trackingContext?.modelOverride || opSettings.modelId)
  const startTime = Date.now()

  try {
    const { text, usage } = await generateText({
      model: getOllamaModel(modelName),
      prompt,
      // Deliberate policy — see LLM_MAX_RETRIES / LLM_REQUEST_TIMEOUT_MS.
      maxRetries: trackingContext?.maxRetries ?? LLM_MAX_RETRIES,
      timeout: { totalMs: trackingContext?.timeoutMs ?? LLM_REQUEST_TIMEOUT_MS }
    })
    if (trackingContext) {
      await logUsage({
        userId: trackingContext.userId,
        modelId: modelName,
        modelType,
        operation: trackingContext.operation,
        entityType: trackingContext.entityType,
        entityId: trackingContext.entityId,
        prompt,
        text,
        usage: normalizeAiSdkUsage(usage),
        success: true,
        durationMs: Date.now() - startTime
      })
    }

    return text
  } catch (error: any) {
    const classification = reportLlmFailure({
      fn: 'generateCoachAnalysis',
      error,
      operation: trackingContext?.operation,
      modelId: modelName,
      durationMs: Date.now() - startTime
    })
    if (trackingContext) {
      await logUsage({
        userId: trackingContext.userId,
        modelId: modelName,
        modelType,
        operation: trackingContext.operation,
        entityType: trackingContext.entityType,
        entityId: trackingContext.entityId,
        prompt,
        usage: {
          inputTokens: 0,
          outputTokens: 0
        },
        success: false,
        error,
        errorType: classification.type,
        durationMs: Date.now() - startTime
      })
    }
    throw error
  }
}

/**
 * Reads a flat-file JSON mock fixture from tests/fixtures/llm-mocks/${operation}.json
 */
export function loadFlatFileMock<T = any>(operation?: string): T {
  const normalizedOp = (operation || 'default_structured')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_]/g, '_')

  const baseDir = path.resolve(process.cwd(), 'tests/fixtures/llm-mocks')
  const specificPath = path.join(baseDir, `${normalizedOp}.json`)
  const fallbackPath = path.join(baseDir, 'default_structured.json')

  try {
    if (fs.existsSync(specificPath)) {
      const content = fs.readFileSync(specificPath, 'utf-8')
      console.log(`[MockLLM] Loaded fixture: tests/fixtures/llm-mocks/${normalizedOp}.json`)
      return JSON.parse(content) as T
    }

    if (fs.existsSync(fallbackPath)) {
      const content = fs.readFileSync(fallbackPath, 'utf-8')
      console.log(`[MockLLM] Loaded fallback: tests/fixtures/llm-mocks/default_structured.json`)
      return JSON.parse(content) as T
    }
  } catch (err) {
    console.error('[MockLLM] Error reading flat-file mock fixture:', err)
  }

  return {
    title: 'Mocked Response',
    executive_summary: 'Default mock response',
    success: true
  } as any
}

/* -------------------------------------------------------------------------- *
 * Structured generation without provider-side schema enforcement
 *
 * Ollama Cloud does not support structured outputs (docs.ollama.com/cloud) and its
 * OpenAI-compatible surface is a documented subset, so `response_format` is not a
 * reliable contract there. Instead of `generateObject`, we:
 *   1. append the JSON Schema to the prompt,
 *   2. parse the first JSON value out of the reply (tolerating code fences),
 *   3. validate it against the same schema with Ajv,
 *   4. on failure, re-prompt once with the validation errors attached.
 *
 * This is the one deliberate capability regression of the Gemini -> Ollama cutover: the
 * schema is still the contract, it is just enforced by the app rather than the provider.
 * -------------------------------------------------------------------------- */

const ajv = new Ajv({
  allErrors: true,
  strict: false,
  allowUnionTypes: true,
  validateFormats: false
})

const schemaValidators = new WeakMap<object, ValidateFunction>()

/**
 * Length caps (`maxLength`) stay **declarative intent**, not a hard gate.
 *
 * `trigger/generate-athlete-profile.ts` documents CW-368 at length: the model once
 * returned several hundred KB for a field meant to hold a short heading, and the run
 * died. The mitigation there is the `description` wording that steers the model; the
 * `maxLength` keys were kept because no validator ever enforced them.
 *
 * Now that validation happens in-process, enforcing those caps unconditionally would
 * turn a slightly-too-long-but-useful field into a failed task: validation error, one
 * repair attempt, then `StructuredOutputError` — losing an otherwise complete analysis.
 * That is a product decision nobody made, so the caps are stripped from the *validator*
 * while staying in the prompt, which is where they do their work.
 */
function stripLengthCaps(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(stripLengthCaps)
  if (!node || typeof node !== 'object') return node

  const clone: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (key === 'maxLength') continue
    clone[key] = stripLengthCaps(value)
  }
  return clone
}

function getSchemaValidator(schema: unknown): ValidateFunction {
  if (!schema || typeof schema !== 'object') {
    throw new TypeError('generateStructuredAnalysis requires a JSON Schema object')
  }
  const cached = schemaValidators.get(schema)
  if (cached) return cached
  const validator = ajv.compile(stripLengthCaps(schema) as object)
  schemaValidators.set(schema, validator)
  return validator
}

export class StructuredOutputError extends Error {
  readonly operation?: string
  readonly validationErrors: string[]
  readonly rawText?: string

  constructor(
    message: string,
    options: { operation?: string; validationErrors?: string[]; rawText?: string } = {}
  ) {
    super(message)
    this.name = 'StructuredOutputError'
    this.operation = options.operation
    this.validationErrors = options.validationErrors ?? []
    this.rawText = options.rawText
  }
}

function formatValidationErrors(
  errors: ReadonlyArray<{ instancePath?: string; message?: string }> | null | undefined
): string[] {
  return (errors ?? []).map(
    (error) => `${error.instancePath || '/'} ${error.message || 'is invalid'}`
  )
}

function extractJsonPayload(raw: string): unknown {
  const trimmed = raw.trim()
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = (fenced?.[1] ?? trimmed).trim()

  const attempts = [candidate]
  const firstBrace = candidate.indexOf('{')
  const lastBrace = candidate.lastIndexOf('}')
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    attempts.push(candidate.slice(firstBrace, lastBrace + 1))
  }
  const firstBracket = candidate.indexOf('[')
  const lastBracket = candidate.lastIndexOf(']')
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    attempts.push(candidate.slice(firstBracket, lastBracket + 1))
  }

  for (const attempt of attempts) {
    try {
      return JSON.parse(attempt)
    } catch {
      // try the next slice
    }
  }

  throw new StructuredOutputError('Model response contained no parseable JSON value', {
    rawText: raw
  })
}

function buildStructuredPrompt(prompt: string, schema: unknown, repairNote?: string): string {
  const repairSection = repairNote
    ? `\n\n## Correction required\nThe previous reply did not satisfy the schema. Fix every issue below and return the full corrected object.\n${repairNote}\n`
    : ''

  return `${prompt}

## Response format
Return ONLY a single JSON value. No markdown, no code fences, no commentary before or after.
The value must validate against this JSON Schema:
${JSON.stringify(schema)}${repairSection}`
}

/** Initial attempt + one repair attempt with the validator's errors fed back. */
const MAX_STRUCTURED_ATTEMPTS = 2

export async function generateStructuredAnalysis<T>(
  prompt: string,
  schema: any,
  modelType: AiModelTier = 'flash',
  trackingContext?: LlmTrackingContext
): Promise<T> {
  if (process.env.MOCK_LLM_RESPONSES === 'true') {
    return loadFlatFileMock<T>(trackingContext?.operation)
  }
  const opSettings = await getLlmOperationSettings(
    trackingContext?.userId,
    trackingContext?.operation
  )
  const modelName = resolveModelId(trackingContext?.modelOverride || opSettings.modelId)
  const validator = getSchemaValidator(schema)
  const startTime = Date.now()

  const usageTotals = {
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    reasoningTokens: 0
  }

  let repairNote: string | undefined
  let lastValidationErrors: string[] = []
  let lastRawText: string | undefined

  try {
    for (let attempt = 0; attempt < MAX_STRUCTURED_ATTEMPTS; attempt++) {
      const { text, usage } = await generateText({
        model: getOllamaModel(modelName),
        prompt: buildStructuredPrompt(prompt, schema, repairNote),
        // Deliberate policy — see LLM_MAX_RETRIES / LLM_REQUEST_TIMEOUT_MS.
        maxRetries: trackingContext?.maxRetries ?? LLM_MAX_RETRIES,
        timeout: { totalMs: trackingContext?.timeoutMs ?? LLM_REQUEST_TIMEOUT_MS }
      })

      const normalizedUsage = normalizeAiSdkUsage(usage)
      usageTotals.inputTokens += normalizedUsage.inputTokens
      usageTotals.outputTokens += normalizedUsage.outputTokens
      usageTotals.cachedTokens += normalizedUsage.cachedTokens
      usageTotals.reasoningTokens += normalizedUsage.reasoningTokens

      lastRawText = text

      let parsed: unknown
      try {
        parsed = extractJsonPayload(text)
      } catch (parseError) {
        if (!(parseError instanceof StructuredOutputError)) throw parseError
        lastValidationErrors = [parseError.message]
        repairNote = `- ${parseError.message} Return the JSON object only.`
        continue
      }

      if (validator(parsed)) {
        if (trackingContext) {
          await logUsage({
            userId: trackingContext.userId,
            modelId: modelName,
            modelType,
            operation: trackingContext.operation,
            entityType: trackingContext.entityType,
            entityId: trackingContext.entityId,
            prompt,
            text: JSON.stringify(parsed),
            usage: usageTotals,
            success: true,
            durationMs: Date.now() - startTime,
            counted: trackingContext.counted
          })
        }

        return parsed as T
      }

      lastValidationErrors = formatValidationErrors(validator.errors)
      repairNote = lastValidationErrors.map((error) => `- ${error}`).join('\n')
    }

    throw new StructuredOutputError(
      `Model output did not satisfy the schema for '${trackingContext?.operation ?? 'unknown'}'`,
      {
        operation: trackingContext?.operation,
        validationErrors: lastValidationErrors,
        rawText: lastRawText
      }
    )
  } catch (error: any) {
    const classification = reportLlmFailure({
      fn: 'generateStructuredAnalysis',
      error,
      operation: trackingContext?.operation,
      modelId: modelName,
      durationMs: Date.now() - startTime
    })
    if (trackingContext) {
      await logUsage({
        userId: trackingContext.userId,
        modelId: modelName,
        modelType,
        operation: trackingContext.operation,
        entityType: trackingContext.entityType,
        entityId: trackingContext.entityId,
        prompt,
        usage: usageTotals,
        success: false,
        error,
        errorType: classification.type,
        durationMs: Date.now() - startTime,
        counted: trackingContext.counted
      })
    }
    // Rethrown unchanged: the caller (and, for background tasks, Trigger.dev's own
    // task-level retry) decides what happens next. See the policy note above for why
    // this function deliberately does not defer or re-enqueue.
    throw error
  }
}

/**
 * Structured generation for call sites that own a Zod schema.
 *
 * Same contract as `generateStructuredAnalysis` — prompt with the schema, parse JSON,
 * validate, one repair attempt — but the source of truth is Zod, which is what these
 * call sites already had before the provider swap.
 */
export async function generateValidatedObject<S extends ZodTypeAny>(params: {
  modelId: string
  schema: S
  /** Mutually exclusive with `messages`. */
  prompt?: string
  messages?: any[]
  instructions?: string
  maxRetries?: number
  timeoutMs?: number
  operation?: string
}): Promise<{
  object: ZodOutput<S>
  usage: {
    inputTokens: number
    outputTokens: number
    cachedTokens: number
    reasoningTokens: number
  }
}> {
  const jsonSchema = zodToJsonSchema(params.schema as any, {
    $refStrategy: 'none',
    target: 'jsonSchema7'
  })

  const buildPrompt = (repairNote?: string) =>
    `${params.prompt ?? ''}

## Response format
Return ONLY a single JSON value. No markdown, no code fences, no commentary before or after.
The value must validate against this JSON Schema:
${JSON.stringify(jsonSchema)}
${repairNote ? `\n## Correction required\n${repairNote}\n` : ''}`.trim()

  const buildMessages = (repairNote?: string) => {
    const messages = (params.messages ?? []).map((message) => ({ ...message }))
    const last = messages[messages.length - 1]
    const instruction = `## Response format
Return ONLY a single JSON value. No markdown, no code fences, no commentary before or after.
The value must validate against this JSON Schema:
${JSON.stringify(jsonSchema)}
${repairNote ? `\n## Correction required\n${repairNote}` : ''}`

    if (!last) {
      messages.push({ role: 'user', content: instruction })
      return messages
    }

    if (typeof last.content === 'string') {
      last.content = `${last.content}\n\n${instruction}`
    } else if (Array.isArray(last.content)) {
      last.content = [...last.content, { type: 'text', text: instruction }]
    } else {
      messages.push({ role: 'user', content: instruction })
    }

    return messages
  }

  const usageTotals = {
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    reasoningTokens: 0
  }

  let repairNote: string | undefined
  let lastIssues: string[] = []
  let lastRawText: string | undefined

  for (let attempt = 0; attempt < MAX_STRUCTURED_ATTEMPTS; attempt++) {
    const request = params.prompt
      ? {
          prompt: buildPrompt(repairNote),
          instructions: params.instructions
        }
      : {
          messages: buildMessages(repairNote),
          instructions: params.instructions
        }

    const { text, usage } = await generateText({
      model: getOllamaModel(params.modelId),
      ...request,
      maxRetries: params.maxRetries ?? 1,
      timeout: { totalMs: params.timeoutMs ?? LLM_REQUEST_TIMEOUT_MS }
    })

    const normalizedUsage = normalizeAiSdkUsage(usage)
    usageTotals.inputTokens += normalizedUsage.inputTokens
    usageTotals.outputTokens += normalizedUsage.outputTokens
    usageTotals.cachedTokens += normalizedUsage.cachedTokens
    usageTotals.reasoningTokens += normalizedUsage.reasoningTokens

    lastRawText = text

    let parsed: unknown
    try {
      parsed = extractJsonPayload(text)
    } catch (error) {
      if (!(error instanceof StructuredOutputError)) throw error
      lastIssues = [error.message]
      repairNote = `- ${error.message} Return the JSON object only.`
      continue
    }

    const result = params.schema.safeParse(parsed)
    if (result.success) {
      return { object: result.data, usage: usageTotals }
    }

    lastIssues = result.error.issues.map(
      (issue) => `${issue.path.join('.') || '/'} ${issue.message}`
    )
    repairNote = lastIssues.map((issue) => `- ${issue}`).join('\n')
  }

  throw new StructuredOutputError(
    `Model output did not satisfy the schema for '${params.operation ?? params.modelId}'`,
    {
      operation: params.operation,
      validationErrors: lastIssues,
      rawText: lastRawText
    }
  )
}

export function buildWorkoutSummary(
  workouts: any[],
  timezone?: string,
  distanceUnits?: string | null
): string {
  return workouts
    .map((w, idx) => {
      const dateStr = timezone
        ? formatUserDate(w.date, timezone, 'MMM d, yyyy')
        : formatDateUTC(w.date, 'MMM d, yyyy')
      const analysisFacts = buildWorkoutAnalysisFactsV2({ workout: w })

      const lines = [
        `### Workout ${idx + 1}: ${w.title}`,
        `- **Date**: ${dateStr}`,
        `- **Duration**: ${Math.round(w.durationSec / 60)} minutes`,
        `- **Type**: ${w.type || 'Unknown'}`
      ]

      // Power metrics
      if (w.averageWatts) lines.push(`- **Average Power**: ${w.averageWatts}W`)
      if (w.normalizedPower) lines.push(`- **Normalized Power**: ${w.normalizedPower}W`)
      if (w.maxWatts) lines.push(`- **Max Power**: ${w.maxWatts}W`)
      if (w.weightedAvgWatts) lines.push(`- **Weighted Avg Power**: ${w.weightedAvgWatts}W`)

      // Heart rate metrics
      if (w.averageHr) lines.push(`- **Average HR**: ${w.averageHr} bpm`)
      if (w.maxHr) lines.push(`- **Max HR**: ${w.maxHr} bpm`)

      // Cadence
      if (w.averageCadence) lines.push(`- **Average Cadence**: ${w.averageCadence} rpm`)
      if (w.maxCadence) lines.push(`- **Max Cadence**: ${w.maxCadence} rpm`)

      // Training load & intensity
      if (w.tss) lines.push(`- **TSS**: ${Math.round(w.tss)}`)
      if (w.trainingLoad) lines.push(`- **Training Load**: ${Math.round(w.trainingLoad)}`)
      if (w.intensity) lines.push(`- **Intensity Factor**: ${w.intensity.toFixed(2)}`)
      if (w.kilojoules) lines.push(`- **Energy**: ${w.kilojoules} kJ`)

      // Distance & elevation
      if (w.distanceMeters)
        lines.push(`- **Distance**: ${formatPromptDistance(w.distanceMeters, distanceUnits)}`)
      if (w.elevationGain) lines.push(`- **Elevation**: ${w.elevationGain}m`)
      if (w.averageSpeed)
        lines.push(`- **Avg Speed**: ${metresPerSecondToKmh(w.averageSpeed).toFixed(1)} km/h`)

      // Performance metrics
      if (w.variabilityIndex)
        lines.push(`- **Variability Index**: ${w.variabilityIndex.toFixed(2)}`)
      if (w.powerHrRatio) lines.push(`- **Power/HR Ratio**: ${w.powerHrRatio.toFixed(2)}`)
      if (w.efficiencyFactor)
        lines.push(`- **Efficiency Factor**: ${w.efficiencyFactor.toFixed(2)}`)
      if (analysisFacts.performanceSignals.decoupling.interpretable) {
        if (
          w.decoupling !== null &&
          w.decoupling !== undefined &&
          analysisFacts.performanceSignals.decoupling.effective !== null
        ) {
          lines.push(
            `- **Decoupling**: ${analysisFacts.performanceSignals.decoupling.effective.toFixed(1)}%`
          )
        }
      } else if (analysisFacts.performanceSignals.decoupling.reason) {
        lines.push(
          `- **Decoupling Guardrail**: Ignore classic decoupling for this workout. ${analysisFacts.performanceSignals.decoupling.reason}`
        )
      }

      // Fitness tracking
      if (w.ctl) lines.push(`- **CTL (Fitness)**: ${Math.round(w.ctl)}`)
      if (w.atl) lines.push(`- **ATL (Fatigue)**: ${Math.round(w.atl)}`)

      // Subjective metrics
      if (w.rpe) lines.push(`- **RPE**: ${w.rpe}/10`)
      if (w.sessionRpe) lines.push(`- **Session RPE**: ${w.sessionRpe}`)
      // Feel is stored as 1-5 (Intervals standard), but AI understands 1-10 better.
      // 1 (Weak) -> 2/10, 5 (Strong) -> 10/10
      if (w.feel) lines.push(`- **Feel**: ${w.feel * 2}/10 (10=Strong, 2=Weak)`)

      // Environmental
      if (w.avgTemp !== null && w.avgTemp !== undefined)
        lines.push(`- **Avg Temperature**: ${w.avgTemp.toFixed(1)}°C`)
      if (w.trainer) lines.push(`- **Indoor Trainer**: Yes`)

      // Balance
      if (w.lrBalance !== null && w.lrBalance !== undefined) {
        const lrGuardrails = analysisFacts.guardrails.lrBalance
        if (lrGuardrails.sourceSemantics === 'human_vs_motor') {
          lines.push(
            `- **Balance Signal Semantics**: Human vs motor contribution signal detected, not true left/right pedaling balance.`
          )
          if (
            lrGuardrails.correctedLeftPct !== null &&
            lrGuardrails.correctedRightPct !== null &&
            lrGuardrails.interpretationMode === 'corrected'
          ) {
            lines.push(
              `- **Human/Motor Balance (Corrected)**: ${lrGuardrails.correctedLeftPct.toFixed(1)}/${lrGuardrails.correctedRightPct.toFixed(1)}`
            )
          } else if (lrGuardrails.correctionReason) {
            lines.push(`- **Balance Guardrail**: ${lrGuardrails.correctionReason}`)
          }
        } else if (lrGuardrails.interpretationMode === 'normal') {
          const rightPct = lrGuardrails.correctedRightPct ?? w.lrBalance
          const leftPct = lrGuardrails.correctedLeftPct ?? 100 - rightPct
          lines.push(
            `- **L/R Balance (Left%/Right%)**: ${leftPct.toFixed(1)}/${rightPct.toFixed(1)}`
          )
          lines.push(
            `- **L/R Dominance**: ${rightPct > 50 ? 'Right' : rightPct < 50 ? 'Left' : 'Even'}`
          )
        } else if (lrGuardrails.correctionReason) {
          lines.push(`- **Balance Guardrail**: ${lrGuardrails.correctionReason}`)
        }
      }

      // Zone Data (from Streams)
      if (w.streams) {
        const hasStreamData = (data: any): boolean => {
          if (!data) return false
          if (Array.isArray(data)) return data.length > 0
          if (typeof data === 'string') {
            return data.length > 2 // minimal JSON array "[]" is 2 chars
          }
          return false
        }

        const availableStreams = []
        if (hasStreamData(w.streams.heartrate)) availableStreams.push('Heart Rate')
        if (hasStreamData(w.streams.watts)) availableStreams.push('Power')
        if (hasStreamData(w.streams.cadence)) availableStreams.push('Cadence')
        if (hasStreamData(w.streams.velocity)) availableStreams.push('Velocity')
        if (hasStreamData(w.streams.latlng)) availableStreams.push('GPS/Location')
        if (hasStreamData(w.streams.altitude)) availableStreams.push('Elevation')
        if (hasStreamData(w.streams.grade)) availableStreams.push('Grade')
        if (hasStreamData(w.streams.temp)) availableStreams.push('Temperature')
        if (hasStreamData(w.streams.torque)) availableStreams.push('Torque')
        if (hasStreamData(w.streams.leftRightBalance)) availableStreams.push('L/R Balance')
        if (hasStreamData(w.streams.hrv)) availableStreams.push('HRV')
        if (hasStreamData(w.streams.respiration)) availableStreams.push('Respiration')

        if (availableStreams.length > 0) {
          lines.push(`- **Available Data Streams**: ${availableStreams.join(', ')}`)
        }

        if (w.streams.hrZoneTimes && Array.isArray(w.streams.hrZoneTimes)) {
          const times = w.streams.hrZoneTimes as number[]
          const totalTime = times.reduce((a, b) => a + b, 0)
          if (totalTime > 0) {
            lines.push(`\n**Heart Rate Zones**:`)
            times.forEach((time, i) => {
              if (time > 0) {
                const pct = ((time / totalTime) * 100).toFixed(1)
                lines.push(`- Z${i + 1}: ${pct}%`)
              }
            })
          }
        }

        if (w.streams.powerZoneTimes && Array.isArray(w.streams.powerZoneTimes)) {
          const times = w.streams.powerZoneTimes as number[]
          const totalTime = times.reduce((a, b) => a + b, 0)
          if (totalTime > 0) {
            lines.push(`\n**Power Zones**:`)
            times.forEach((time, i) => {
              if (time > 0) {
                const pct = ((time / totalTime) * 100).toFixed(1)
                lines.push(`- Z${i + 1}: ${pct}%`)
              }
            })
          }
        }
      }

      // Description
      if (w.description) lines.push(`\n**Description**: ${w.description}`)

      // Athlete Notes
      if (w.notes) lines.push(`\n**Athlete Notes**: ${w.notes}`)

      // Plan Adherence (if linked)
      if (w.plannedWorkout) {
        lines.push(`\n**Plan Adherence**:`)
        lines.push(`- **Planned Title**: ${w.plannedWorkout.title}`)
        if (w.plannedWorkout.durationSec) {
          const plannedDur = Math.round(w.plannedWorkout.durationSec / 60)
          const actualDur = Math.round(w.durationSec / 60)
          const diff = actualDur - plannedDur
          lines.push(
            `- **Duration**: ${plannedDur}m (Actual: ${actualDur}m, ${diff > 0 ? '+' : ''}${diff}m)`
          )
        }
        if (w.plannedWorkout.tss) {
          const plannedTSS = Math.round(w.plannedWorkout.tss)
          const actualTSS = Math.round(w.tss || 0)
          const diff = actualTSS - plannedTSS
          lines.push(
            `- **TSS**: ${plannedTSS} (Actual: ${actualTSS}, ${diff > 0 ? '+' : ''}${diff})`
          )
        }
      }

      // AI Analysis Summary (if available)
      if (w.aiAnalysisJson) {
        const analysis = w.aiAnalysisJson as any
        lines.push(`\n**AI Analysis Insights**:`)

        if (analysis.strengths && analysis.strengths.length > 0) {
          lines.push(`- **Strengths**: ${analysis.strengths.join(', ')}`)
        }

        if (analysis.weaknesses && analysis.weaknesses.length > 0) {
          lines.push(`- **Areas for Improvement**: ${analysis.weaknesses.join(', ')}`)
        }

        if (analysis.recommendations && analysis.recommendations.length > 0) {
          lines.push(`- **Previous Recommendations**:`)
          analysis.recommendations.slice(0, 3).forEach((rec: any) => {
            const title = typeof rec === 'string' ? rec : rec.title
            const desc = typeof rec === 'object' ? `: ${rec.description}` : ''
            lines.push(`  * ${title}${desc}`)
          })
        }
      }

      return lines.join('\n')
    })
    .join('\n\n')
}

/**
 * Build a very compact summary of workouts for context in planning tasks.
 */
export function buildConciseWorkoutSummary(workouts: any[], timezone?: string): string {
  return workouts
    .map((w, idx) => {
      const dateStr = formatDateUTC(w.date, 'MMM d')
      const duration = Math.round(w.durationSec / 60)
      const intensity = w.intensity ? ` (IF: ${w.intensity.toFixed(2)})` : ''
      const tss = w.tss ? ` TSS: ${Math.round(w.tss)}` : ''
      const power = w.averageWatts ? ` ${w.averageWatts}W` : ''

      return `${idx + 1}. ${dateStr}: ${w.type} - ${w.title} [${duration}m${tss}${intensity}${power}]`
    })
    .join('\n')
}

export function buildMetricsSummary(metrics: any[], timezone?: string): string {
  return metrics
    .map((m) => {
      const dateStr = formatDateUTC(m.date, 'MMM d, yyyy')

      const parts = [`**${dateStr}**:`]

      // Recovery metrics
      if (m.recoveryScore !== null) parts.push(`Recovery ${m.recoveryScore}%`)
      if (m.hrv !== null) parts.push(`HRV (rMSSD) ${m.hrv}ms`)
      if (m.hrvSdnn !== null && m.hrvSdnn !== undefined) parts.push(`HRV (SDNN) ${m.hrvSdnn}ms`)
      if (m.restingHr !== null) parts.push(`Resting HR ${m.restingHr}bpm`)

      // Sleep metrics
      if (m.sleepHours !== null) parts.push(`Sleep ${m.sleepHours.toFixed(1)}h`)
      if (m.sleepScore !== null) parts.push(`Sleep Score ${m.sleepScore}%`)

      // Additional metrics
      if (m.spO2 !== null) parts.push(`SpO2 ${m.spO2}%`)
      if (m.respiration !== null) parts.push(`Respiration ${m.respiration}br/min`)
      if (m.readiness !== null) parts.push(`Readiness ${m.readiness}/10`)

      // Subjective wellness
      if (m.fatigue !== null) parts.push(`Fatigue ${m.fatigue}/10 (${getFatigueLabel(m.fatigue)})`)
      if (m.soreness !== null)
        parts.push(`Soreness ${m.soreness}/10 (${getSorenessLabel(m.soreness)})`)
      if (m.stress !== null)
        parts.push(`Stress ${normalizeStressScore(m.stress)}/10 (${getStressLabel(m.stress)})`)
      if (m.mood !== null) parts.push(`Mood ${m.mood}/10 (${getMoodLabel(m.mood)})`)
      if (m.motivation !== null)
        parts.push(`Motivation ${m.motivation}/10 (${getMotivationLabel(m.motivation)})`)
      if (m.hydration !== null)
        parts.push(`Hydration ${m.hydration} (${getHydrationLabel(m.hydration)})`)
      if (m.injury !== null) parts.push(`Injury ${m.injury} (${getInjuryLabel(m.injury)})`)

      return parts.join(', ')
    })
    .join('\n')
}

/**
 * Build a comprehensive workout summary including raw JSON data if available.
 * Use this when you want the AI to have access to ALL available data including
 * fields that might not be normalized yet.
 *
 * @param workouts Array of workout objects
 * @param includeRawJson Whether to include the complete rawJson field (default: false)
 * @param timezone Optional timezone for date formatting
 * @param distanceUnits Optional athlete distance unit preference ('Miles' or 'Kilometers')
 */
export function buildComprehensiveWorkoutSummary(
  workouts: any[],
  includeRawJson = false,
  timezone?: string,
  distanceUnits?: string | null
): string {
  const summary = buildWorkoutSummary(workouts, timezone, distanceUnits)

  if (!includeRawJson) {
    return summary
  }

  // Add raw JSON data for workouts that have it
  const rawDataSection = workouts
    .filter((w) => w.rawJson)
    .map((w, idx) => {
      return `\n### Raw Data for Workout ${idx + 1}:\n\`\`\`json\n${JSON.stringify(w.rawJson, null, 2)}\n\`\`\``
    })
    .join('\n')

  return rawDataSection ? `${summary}\n\n## Complete Raw Data\n${rawDataSection}` : summary
}
