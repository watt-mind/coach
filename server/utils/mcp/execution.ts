import { isWriteRefusal, refuseWrite } from '../ai-tools/write-refusal'
import { prisma } from '../db'
import { getUserAiSettings } from '../ai-user-settings'
import { getToolsWithContext } from '../ai-tools'
import { getToolResultError } from '../chat/tool-execution'
import { hashToolArgs } from '../chat/turns'
import { isToolAllowedByPolicy, MCP_TOOL_POLICY_BY_NAME } from './tool-manifest'
import type { getEnabledMcpPhases } from './tool-manifest'
import { mapExecutionError, McpClientError, mcpSuccessResult } from './errors'
import type { McpAuthContext, McpToolCallResult } from './types'
import { assertQuotaAllowed } from '../quotas/http'
import { isQuotaExceededError } from '../quotas/engine'
import { isMcpToolAvailable } from './tool-availability'
import { mcpMetrics } from './metrics'
import { readMcpArguments } from './input-schema'

const RATE_LIMIT_WINDOW_MS = 60_000
const RATE_LIMIT_PER_TOKEN = 120
const RATE_LIMIT_PER_USER = 300

type RateBucket = { count: number; resetAt: number }
const tokenRateBuckets = new Map<string, RateBucket>()
const userRateBuckets = new Map<string, RateBucket>()

/** The `error` of a job status is that of the job: reading the status worked. */
const isJobStatus = (result: any) => Boolean(result?.job_id && result.status)

function checkRateLimit(key: string, buckets: Map<string, RateBucket>, limit: number) {
  const now = Date.now()
  const bucket = buckets.get(key)
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS })
    return
  }
  bucket.count += 1
  if (bucket.count > limit) {
    mcpMetrics.recordRateLimitHit()
    throw new McpClientError('Rate limit exceeded', 'rate_limit_exceeded')
  }
}

function stripIdempotencyKey(args: Record<string, unknown>) {
  const { _idempotencyKey, ...rest } = args
  return {
    idempotencyKey: typeof _idempotencyKey === 'string' ? _idempotencyKey : undefined,
    args: rest
  }
}

async function enforceQuota(operation: string | undefined, userId: string) {
  if (!operation) return
  try {
    await assertQuotaAllowed(userId, operation)
  } catch (error: any) {
    if (error?.statusCode === 429) {
      mcpMetrics.recordQuotaDenial()
      throw new McpClientError('Quota exceeded', 'quota_exceeded')
    }
    throw error
  }
}

/**
 * `McpIdempotencyKey.responseHash` holds the arguments of the first request and, once it is
 * completed, its response. Rows from before the arguments were added hold only the response.
 */
type StoredRequest = { argsHash: string; response?: McpToolCallResult }

const storeRequest = (request: StoredRequest) => JSON.stringify(request)

function readStoredRequest(stored: string | null): Partial<StoredRequest> {
  if (!stored) return {}
  try {
    const value = JSON.parse(stored)
    return typeof value?.argsHash === 'string' ? value : { response: value }
  } catch {
    return { response: mcpSuccessResult({ idempotentReplay: true }) }
  }
}

async function reserveIdempotencyKey(params: {
  appId: string
  tokenId: string
  toolName: string
  idempotencyKey: string
  argsHash: string
}): Promise<McpToolCallResult | null> {
  const responseHash = storeRequest({ argsHash: params.argsHash })
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000)
  try {
    await prisma.mcpIdempotencyKey.create({
      data: {
        appId: params.appId,
        tokenId: params.tokenId,
        toolName: params.toolName,
        idempotencyKey: params.idempotencyKey,
        status: 'in_progress',
        responseHash,
        expiresAt
      }
    })
    return null
  } catch {
    const existing = await prisma.mcpIdempotencyKey.findUnique({
      where: {
        appId_tokenId_toolName_idempotencyKey: {
          appId: params.appId,
          tokenId: params.tokenId,
          toolName: params.toolName,
          idempotencyKey: params.idempotencyKey
        }
      }
    })
    if (!existing) {
      throw new McpClientError('Idempotency conflict', 'idempotency_conflict')
    }
    const now = new Date()
    if (existing.expiresAt <= now || existing.status === 'refused') {
      // One statement, so that only one of several simultaneous requests takes the key over.
      const takenOver = await prisma.mcpIdempotencyKey.updateMany({
        where: {
          id: existing.id,
          ...(existing.status === 'refused' ? { status: 'refused' } : { expiresAt: { lte: now } })
        },
        data: { status: 'in_progress', responseHash, expiresAt }
      })
      if (takenOver.count > 0) return null
      throw new McpClientError('Duplicate request in progress', 'idempotency_in_progress')
    }
    const stored = readStoredRequest(existing.responseHash)
    if (stored.argsHash && stored.argsHash !== params.argsHash) {
      throw new McpClientError(
        'Idempotency key was already used with different arguments',
        'idempotency_key_reused'
      )
    }
    if (existing.status === 'completed' && stored.response) return stored.response
    if (existing.status === 'in_progress') {
      throw new McpClientError('Duplicate request in progress', 'idempotency_in_progress')
    }
    throw new McpClientError(
      'Idempotency key already used with a failed result',
      'idempotency_failed'
    )
  }
}

async function finalizeIdempotencyKey(params: {
  appId: string
  tokenId: string
  toolName: string
  idempotencyKey: string
  status: 'completed' | 'failed' | 'refused'
  responseHash?: string
}) {
  await prisma.mcpIdempotencyKey.update({
    where: {
      appId_tokenId_toolName_idempotencyKey: {
        appId: params.appId,
        tokenId: params.tokenId,
        toolName: params.toolName,
        idempotencyKey: params.idempotencyKey
      }
    },
    data: {
      status: params.status,
      responseHash: params.responseHash
    }
  })
}

export async function executeMcpTool(
  ctx: McpAuthContext,
  toolName: string,
  rawArgs: Record<string, unknown>,
  options: {
    enabledPhases: ReturnType<typeof getEnabledMcpPhases>
    registryTools?: Record<
      string,
      { inputSchema?: unknown; execute?: (args: unknown) => Promise<unknown> }
    >
  }
): Promise<McpToolCallResult> {
  const policy = MCP_TOOL_POLICY_BY_NAME.get(toolName)
  if (!policy || !options.enabledPhases.has(policy.phase)) {
    throw new McpClientError('Tool not found', 'tool_not_found')
  }
  if (!isToolAllowedByPolicy(toolName, ctx.scopes, options.enabledPhases)) {
    throw new McpClientError('Insufficient scope for tool', 'insufficient_scope')
  }
  if (!isMcpToolAvailable(toolName, options.enabledPhases)) {
    throw new McpClientError('Tool temporarily unavailable', 'tool_unavailable')
  }

  checkRateLimit(ctx.tokenId, tokenRateBuckets, RATE_LIMIT_PER_TOKEN)
  checkRateLimit(ctx.userId, userRateBuckets, RATE_LIMIT_PER_USER)

  const { idempotencyKey: argKey, args } = stripIdempotencyKey(rawArgs)
  const idempotencyKey = ctx.idempotencyKey || argKey
  const argsHash = hashToolArgs(args)

  if (policy.mutates && idempotencyKey) {
    const cachedResult = await reserveIdempotencyKey({
      appId: ctx.appId,
      tokenId: ctx.tokenId,
      toolName,
      idempotencyKey,
      argsHash
    })
    if (cachedResult) return cachedResult
  }

  const audit = await prisma.mcpToolExecution.create({
    data: {
      userId: ctx.userId,
      appId: ctx.appId,
      tokenId: ctx.tokenId,
      requestId: ctx.requestId,
      toolName,
      argsHash,
      status: 'started'
    }
  })

  const startedAt = Date.now()
  try {
    await enforceQuota(policy.quotaOperation, ctx.userId)

    const user = await prisma.user.findUnique({ where: { id: ctx.userId } })
    if (!user || user.deactivatedAt) {
      throw new McpClientError('Account deactivated', 'account_deactivated')
    }

    const aiSettings = await getUserAiSettings(ctx.userId)
    const mcpRuntimeContext = {
      scopes: new Set(ctx.scopes),
      enabledPhases: options.enabledPhases
    }
    const tools =
      options.registryTools ||
      getToolsWithContext(
        ctx.userId,
        user.timezone || 'UTC',
        aiSettings,
        undefined,
        undefined,
        mcpRuntimeContext
      )
    const tool = tools[toolName as keyof typeof tools] as
      | {
          execute?: (args: unknown) => Promise<unknown>
          description?: string
          inputSchema?: unknown
        }
      | undefined

    if (!tool?.execute) {
      throw new McpClientError('Tool not available for this account', 'tool_unavailable')
    }

    const input = readMcpArguments(tool.inputSchema, args)
    const result =
      'error' in input
        ? refuseWrite({ success: false, error: input.error })
        : await Promise.race([
            tool.execute(input.args),
            new Promise<never>((_, reject) => {
              setTimeout(
                () => reject(new McpClientError('Tool execution timed out', 'timeout')),
                policy.timeoutMs
              )
            })
          ])

    // Tools report expected failures in their result. The client gets that result, as an error.
    const failed = getToolResultError(result) !== null && !isJobStatus(result)
    const response = { ...mcpSuccessResult(result), ...(failed ? { isError: true } : {}) }
    const status = failed ? 'failed' : 'completed'

    await prisma.mcpToolExecution.update({
      where: { id: audit.id },
      data: {
        status,
        ...(failed ? { errorCode: 'tool_error' } : {}),
        durationMs: Date.now() - startedAt,
        completedAt: new Date()
      }
    })

    if (policy.mutates && idempotencyKey) {
      await finalizeIdempotencyKey({
        appId: ctx.appId,
        tokenId: ctx.tokenId,
        toolName,
        idempotencyKey,
        // A refused write changed nothing, so its key may be used again.
        status: failed && isWriteRefusal(result) ? 'refused' : status,
        ...(failed ? {} : { responseHash: storeRequest({ argsHash, response }) })
      })
    }

    return response
  } catch (error) {
    const normalizedError = isQuotaExceededError(error)
      ? (() => {
          mcpMetrics.recordQuotaDenial()
          return new McpClientError('Quota exceeded', 'quota_exceeded')
        })()
      : error

    await prisma.mcpToolExecution.update({
      where: { id: audit.id },
      data: {
        status: 'failed',
        errorCode:
          normalizedError instanceof McpClientError ? normalizedError.code : 'internal_error',
        durationMs: Date.now() - startedAt,
        completedAt: new Date()
      }
    })

    if (policy.mutates && idempotencyKey) {
      await finalizeIdempotencyKey({
        appId: ctx.appId,
        tokenId: ctx.tokenId,
        toolName,
        idempotencyKey,
        status: 'failed'
      }).catch(() => undefined)
    }

    return mapExecutionError(normalizedError)
  }
}
