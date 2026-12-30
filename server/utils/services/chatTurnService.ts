import type { Prisma } from '@prisma/client'
import * as Sentry from '@sentry/nuxt'
import { prisma } from '../db'
import { expandStoredChatMessages, truncateMessages } from '../chat/history'
import { buildReplyNote } from '../chat/history-notes'
import { buildKeptChangesNote, findKeptAdditions } from '../chat/kept-changes'
import {
  dropRetriedAttempts,
  shouldExcludeAssistantMessageFromHistory
} from '../chat/message-state'
import { attachTurnSkillSelections } from '../chat/turn-skill-selection'
import { getToolResultError } from '../chat/tool-execution'
import { answerText, getChatAnswerLocale } from '../chat/answer-texts'
import { findUnstartedDenial, settlesApproval } from '../chat/approval-continuation'
import { resolveSavedChange, withConfirmation } from '../chat/uncertain-changes'
import { getJsonObject, toPrismaInputJsonValue } from '../prisma-json'
import {
  ACTIVE_CHAT_TURN_STATUSES,
  CHAT_TURN_EVENT_TYPE,
  CHAT_TURN_HEARTBEAT_TIMEOUT_MS,
  CHAT_TURN_QUEUED_SIGNAL,
  CHAT_TURN_TIMEOUT_REASON,
  CHAT_TURN_STATUS,
  type ChatTurnStatus,
  isActiveChatTurnStatus,
  shouldResumeTurn
} from '../chat/turns'
import { publishRealtimeSignal } from '../realtime-bus'

type PersistedRequestSnapshot = {
  messages: any[]
  /** Set once the history was rebuilt for execution, so recovery reuses the same messages. */
  historyResolvedAt?: string
  files?: any[]
  replyMessage?: any
  lastMessageId?: string
  content?: string
  coachingContext?: {
    actorUserId?: string
    isCoaching?: boolean
  }
}

type NewTurn = {
  roomId: string
  userId: string
  userMessageId: string
  request: PersistedRequestSnapshot
  lineageId?: string
  retryOfTurnId?: string
  /** The approval that the turn carries out. */
  approvalId?: string
}

function getDeploymentIdentity() {
  return (
    process.env.VERCEL_DEPLOYMENT_ID ||
    process.env.RAILWAY_DEPLOYMENT_ID ||
    process.env.RENDER_INSTANCE_ID ||
    process.env.VERCEL_GIT_COMMIT_SHA ||
    process.env.HOSTNAME ||
    'unknown'
  )
}

/** Reading the history of a long chat can take longer than the default of five seconds. */
const CREATE_TURN_TRANSACTION = { maxWait: 10_000, timeout: 20_000 }

class ChatTurnService {
  private readonly maxRecoveryAttempts = Math.max(
    0,
    Number(process.env.CHAT_TURN_MAX_RECOVERY_ATTEMPTS || 2)
  )

  getTurnMetadata(turn: { metadata?: Prisma.JsonValue | null }) {
    return getJsonObject(turn.metadata) || {}
  }

  mergeTurnMetadata(
    turn: { metadata?: Prisma.JsonValue | null } | null | undefined,
    patch: Record<string, any>
  ) {
    return {
      ...this.getTurnMetadata(turn || {}),
      ...patch
    } as Prisma.InputJsonValue
  }

  getRequestSnapshot(turn: { metadata?: Prisma.JsonValue | null }): PersistedRequestSnapshot {
    const metadata = this.getTurnMetadata(turn)
    return {
      messages: Array.isArray(metadata.request?.messages) ? metadata.request.messages : [],
      files: Array.isArray(metadata.request?.files) ? metadata.request.files : [],
      replyMessage: metadata.request?.replyMessage,
      lastMessageId:
        typeof metadata.request?.lastMessageId === 'string'
          ? metadata.request.lastMessageId
          : undefined,
      content: typeof metadata.request?.content === 'string' ? metadata.request.content : undefined,
      coachingContext:
        metadata.request?.coachingContext && typeof metadata.request.coachingContext === 'object'
          ? metadata.request.coachingContext
          : undefined
    }
  }

  async createTurn(params: NewTurn, tx?: Prisma.TransactionClient) {
    if (tx) return await this.insertTurn(tx, params)
    return await prisma.$transaction((ownTx) => this.insertTurn(ownTx, params))
  }

  /**
   * Creates the turn of an incoming message, or returns the one that a parallel request already
   * created for the same message or the same approval. The message is saved with `messageMetadata`
   * under the same lock, so the turn carries out the very answer that stays stored with it.
   */
  async createTurnOnce(
    params: Omit<NewTurn, 'request'> & {
      request: Omit<PersistedRequestSnapshot, 'messages'>
      messageMetadata?: Record<string, any>
    }
  ) {
    const { messageMetadata, request, ...newTurn } = params
    const { roomId, userMessageId, approvalId } = newTurn
    const lockKey = `chat-turn:${roomId}:${approvalId || userMessageId}`

    return await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`

      const existing = await tx.chatTurn.findFirst({
        where: {
          roomId,
          OR: [
            { userMessageId },
            ...(approvalId ? [{ metadata: { path: ['approvalId'], equals: approvalId } }] : [])
          ]
        },
        orderBy: { createdAt: 'desc' }
      })
      if (
        existing &&
        (existing.userMessageId === userMessageId ||
          !(await this.canAnswerAgain(tx, existing, approvalId!)))
      ) {
        return { turn: existing, created: false }
      }

      // A saved denial wins over an approval that reaches the lock first.
      const denial = approvalId ? await findUnstartedDenial(tx, roomId, approvalId) : null
      const messageId = denial?.id || userMessageId
      if (messageId !== userMessageId) {
        await tx.chatMessage.deleteMany({ where: { id: userMessageId, roomId, turnId: null } })
      }

      const where = { id: messageId, roomId }
      if (messageMetadata && !denial) {
        const isApproval = messageMetadata.toolResponse?.[0]?.approved === true
        await tx.chatMessage.updateMany({
          where: {
            ...where,
            // A denial that another request saved since the lookup above stays.
            ...(isApproval && {
              metadata: { path: ['toolResponse', '0', 'approved'], equals: true }
            })
          },
          data: { metadata: messageMetadata }
        })
      }
      const messages = await this.buildStableRequestMessages(roomId, messageId, 25, tx)
      const turn = await this.insertTurn(tx, {
        ...newTurn,
        userMessageId: messageId,
        request: { ...request, lastMessageId: messageId, messages }
      })
      const saved = await tx.chatMessage.findFirst({ where, select: { metadata: true } })
      await tx.chatMessage.updateMany({
        where,
        data: {
          turnId: turn.id,
          metadata: { ...getJsonObject(saved?.metadata), turnId: turn.id, turnStatus: turn.status }
        }
      })
      return { turn, created: true }
    }, CREATE_TURN_TRANSACTION)
  }

  private async canAnswerAgain(
    tx: Prisma.TransactionClient,
    turn: { userMessageId: string },
    approvalId: string
  ) {
    const message = await tx.chatMessage.findUnique({
      where: { id: turn.userMessageId },
      select: { turnId: true, metadata: true, turn: { select: { status: true } } }
    })
    return !!message && !(await settlesApproval(message, approvalId, tx))
  }

  private async insertTurn(tx: Prisma.TransactionClient, params: NewTurn) {
    const turn = await tx.chatTurn.create({
      data: {
        roomId: params.roomId,
        userId: params.userId,
        userMessageId: params.userMessageId,
        status: CHAT_TURN_STATUS.QUEUED,
        lineageId: params.lineageId || 'pending',
        retryOfTurnId: params.retryOfTurnId,
        startedAt: null,
        finishedAt: null,
        lastHeartbeatAt: new Date(),
        metadata: {
          request: params.request,
          ...(params.approvalId ? { approvalId: params.approvalId } : {})
        } as any
      }
    })

    const lineageId = params.lineageId || turn.id

    await tx.chatTurn.update({
      where: { id: turn.id },
      data: { lineageId }
    })

    return {
      ...turn,
      lineageId
    }
  }

  async enqueueTurn(turnId: string, userId: string) {
    const runId = `app:${userId}:${turnId}:${Date.now()}`

    // A worker can claim the turn as soon as it is saved as QUEUED. Its claim must stay in place.
    await prisma.chatTurn.updateMany({
      where: { id: turnId, status: CHAT_TURN_STATUS.QUEUED },
      data: {
        runId,
        lastHeartbeatAt: new Date()
      }
    })
    const turn = await prisma.chatTurn.findUniqueOrThrow({
      where: { id: turnId },
      select: { id: true, status: true }
    })

    // Wake local runner immediately and notify peer instances over the shared Redis channel.
    ;(
      globalThis as { __coachWattzChatTurnRunner?: { wake?: () => void } }
    ).__coachWattzChatTurnRunner?.wake?.()
    void publishRealtimeSignal(CHAT_TURN_QUEUED_SIGNAL)

    return {
      id: runId,
      turnId: turn.id,
      status: turn.status,
      kind: 'in_process'
    }
  }

  async claimNextQueuedTurn(workerId: string) {
    // Statuses that indicate a room already has an in-progress turn
    const blockingStatuses = [
      CHAT_TURN_STATUS.RECEIVED,
      CHAT_TURN_STATUS.RUNNING,
      CHAT_TURN_STATUS.STREAMING,
      CHAT_TURN_STATUS.WAITING_FOR_TOOLS
    ] as const

    // Rooms whose row another transaction holds right now; the next poll tries them again.
    const lockedRoomIds: string[] = []

    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        // Step 1: find all rooms that currently have an active turn
        const activeTurnRooms = await prisma.chatTurn.findMany({
          where: { status: { in: [...blockingStatuses] } },
          select: { roomId: true },
          distinct: ['roomId']
        })
        const blockedRoomIds = activeTurnRooms.map((t) => t.roomId)

        // Step 2: find the oldest queued turn in an unblocked room
        const skippedRoomIds = [...blockedRoomIds, ...lockedRoomIds]
        const candidate = await prisma.chatTurn.findFirst({
          where: {
            status: CHAT_TURN_STATUS.QUEUED,
            ...(skippedRoomIds.length > 0 ? { roomId: { notIn: skippedRoomIds } } : {})
          },
          orderBy: [{ createdAt: 'asc' }]
        })

        if (!candidate) {
          if (blockedRoomIds.length > 0) {
            // There may still be queued turns, but all their rooms are blocked.
            // They will become claimable once the active turns complete or are
            // recovered by the heartbeat sweep.
            const pendingCount = await prisma.chatTurn.count({
              where: { status: CHAT_TURN_STATUS.QUEUED }
            })
            if (pendingCount > 0) {
              console.warn(
                `[ChatTurnService] ${pendingCount} queued turn(s) are blocked by ${blockedRoomIds.length} room(s) with active turns. They will be processed once those turns complete.`
              )
            }
          }
          return null
        }

        // Step 3: claim under the room's row lock. Workers claiming in the same room take turns, and
        // the checks below run after the lock is held, so they see a claim that was just committed.
        const claimed = await prisma.$transaction(async (tx) => {
          const lockedRooms = await tx.$queryRaw<
            { id: string }[]
          >`SELECT "id" FROM "ChatRoom" WHERE "id" = ${candidate.roomId} FOR UPDATE SKIP LOCKED`
          if (lockedRooms.length === 0) {
            lockedRoomIds.push(candidate.roomId)
            return null
          }

          const activeTurn = await tx.chatTurn.findFirst({
            where: { roomId: candidate.roomId, status: { in: [...blockingStatuses] } },
            select: { id: true }
          })
          if (activeTurn) return null

          const nextTurn = await tx.chatTurn.findFirst({
            where: { roomId: candidate.roomId, status: CHAT_TURN_STATUS.QUEUED },
            orderBy: [{ createdAt: 'asc' }],
            select: { id: true }
          })
          if (!nextTurn) return null

          const { count } = await tx.chatTurn.updateMany({
            where: {
              id: nextTurn.id,
              status: CHAT_TURN_STATUS.QUEUED
            },
            data: {
              status: CHAT_TURN_STATUS.RECEIVED,
              runId: `app-worker:${workerId}:${nextTurn.id}:${Date.now()}`,
              lastHeartbeatAt: new Date()
            }
          })
          if (count === 0) return null

          return await tx.chatTurn.findUnique({ where: { id: nextTurn.id } })
        })

        if (claimed) return claimed
        // Another worker got there first — retry with fresh state
      } catch (err: any) {
        console.error(`[ChatTurnService] Error in claimNextQueuedTurn attempt ${attempt}:`, {
          code: err?.code,
          message: err?.message,
          stack: err?.stack
        })
        // Wait a small bit before retry
        await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)))
      }
    }

    return null
  }

  async tryStartExecution(
    turnId: string,
    runId: string | null | undefined,
    data: Partial<{
      startedAt: Date | null
      finishedAt: Date | null
      failureReason: string | null
      assistantMessageId: string | null
      providerRequestId: string | null
      metadata: Prisma.InputJsonValue
    }> = {}
  ) {
    if (!runId) {
      return null
    }

    const started = await prisma.chatTurn.updateMany({
      where: {
        id: turnId,
        runId,
        status: CHAT_TURN_STATUS.RECEIVED
      },
      data: {
        status: CHAT_TURN_STATUS.RUNNING,
        lastHeartbeatAt: new Date(),
        ...(data.startedAt !== undefined ? { startedAt: data.startedAt } : {}),
        ...(data.finishedAt !== undefined ? { finishedAt: data.finishedAt } : {}),
        ...(data.failureReason !== undefined ? { failureReason: data.failureReason } : {}),
        ...(data.assistantMessageId !== undefined
          ? { assistantMessageId: data.assistantMessageId }
          : {}),
        ...(data.providerRequestId !== undefined
          ? { providerRequestId: data.providerRequestId }
          : {}),
        ...(data.metadata !== undefined ? { metadata: data.metadata } : {})
      }
    })

    if (started.count === 0) {
      return null
    }

    return await prisma.chatTurn.findUnique({
      where: { id: turnId }
    })
  }

  async updateStatus(
    turnId: string,
    status: ChatTurnStatus,
    data: Partial<{
      startedAt: Date | null
      finishedAt: Date | null
      failureReason: string | null
      assistantMessageId: string | null
      providerRequestId: string | null
      metadata: Prisma.InputJsonValue
    }> = {}
  ) {
    return await prisma.chatTurn.update({
      where: { id: turnId },
      data: {
        status,
        lastHeartbeatAt: new Date(),
        ...(data.startedAt !== undefined ? { startedAt: data.startedAt } : {}),
        ...(data.finishedAt !== undefined ? { finishedAt: data.finishedAt } : {}),
        ...(data.failureReason !== undefined ? { failureReason: data.failureReason } : {}),
        ...(data.assistantMessageId !== undefined
          ? { assistantMessageId: data.assistantMessageId }
          : {}),
        ...(data.providerRequestId !== undefined
          ? { providerRequestId: data.providerRequestId }
          : {}),
        ...(data.metadata !== undefined ? { metadata: data.metadata } : {})
      }
    })
  }

  async updateStatusIfOwned(
    turnId: string,
    runId: string,
    status: ChatTurnStatus,
    data: Partial<{
      startedAt: Date | null
      finishedAt: Date | null
      failureReason: string | null
      assistantMessageId: string | null
      providerRequestId: string | null
      metadata: Prisma.InputJsonValue
    }> = {}
  ) {
    return await prisma.chatTurn.updateMany({
      where: { id: turnId, runId },
      data: {
        status,
        lastHeartbeatAt: new Date(),
        ...(data.startedAt !== undefined ? { startedAt: data.startedAt } : {}),
        ...(data.finishedAt !== undefined ? { finishedAt: data.finishedAt } : {}),
        ...(data.failureReason !== undefined ? { failureReason: data.failureReason } : {}),
        ...(data.assistantMessageId !== undefined
          ? { assistantMessageId: data.assistantMessageId }
          : {}),
        ...(data.providerRequestId !== undefined
          ? { providerRequestId: data.providerRequestId }
          : {}),
        ...(data.metadata !== undefined ? { metadata: data.metadata } : {})
      }
    })
  }

  async heartbeat(turnId: string, status?: ChatTurnStatus, runId?: string | null) {
    return await prisma.chatTurn.updateMany({
      where: {
        id: turnId,
        ...(runId ? { runId } : {})
      },
      data: {
        lastHeartbeatAt: new Date(),
        ...(status ? { status } : {})
      }
    })
  }

  async heartbeatWithTelemetry(turnId: string, runId: string, telemetry: Record<string, unknown>) {
    const turn = await prisma.chatTurn.findUnique({
      where: { id: turnId },
      select: { runId: true, metadata: true }
    })

    if (!turn || turn.runId !== runId) return { count: 0 }

    return await prisma.chatTurn.updateMany({
      where: { id: turnId, runId },
      data: {
        lastHeartbeatAt: new Date(),
        metadata: this.mergeTurnMetadata(turn as any, telemetry)
      }
    })
  }

  async recordEvent(turnId: string, type: string, data?: Prisma.InputJsonValue) {
    return await prisma.chatTurnEvent.create({
      data: {
        turnId,
        type,
        ...(data !== undefined ? { data } : {})
      }
    })
  }

  async createAssistantDraft(params: {
    turnId: string
    roomId: string
    status: ChatTurnStatus
    runId?: string
    existingMessageId?: string | null
  }) {
    if (params.existingMessageId) {
      const existingMessage = await prisma.chatMessage.findUnique({
        where: { id: params.existingMessageId },
        select: { metadata: true }
      })

      return await prisma.chatMessage.update({
        where: { id: params.existingMessageId },
        data: {
          content: ' ',
          metadata: {
            ...((existingMessage?.metadata as any) || {}),
            isDraft: true,
            turnId: params.turnId,
            turnStatus: params.status,
            runId: params.runId,
            hideUntilContent: true,
            hiddenBecauseEmptyFailure: false
          } as any,
          turnId: params.turnId
        }
      })
    }

    const message = await prisma.chatMessage.create({
      data: {
        content: ' ',
        roomId: params.roomId,
        senderId: 'ai_agent',
        seen: {},
        turnId: params.turnId,
        metadata: {
          isDraft: true,
          turnId: params.turnId,
          turnStatus: params.status,
          runId: params.runId,
          hideUntilContent: true,
          hiddenBecauseEmptyFailure: false
        } as any
      }
    })

    await prisma.chatRoom.update({
      where: { id: params.roomId },
      data: { lastMessageAt: new Date() }
    })

    await prisma.chatTurn.update({
      where: { id: params.turnId },
      data: { assistantMessageId: message.id }
    })

    return message
  }

  async updateAssistantDraft(params: {
    messageId: string
    content: string
    metadata?: Prisma.InputJsonValue
  }) {
    return await prisma.chatMessage.update({
      where: { id: params.messageId },
      data: {
        content: params.content || ' ',
        ...(params.metadata !== undefined ? { metadata: params.metadata } : {})
      }
    })
  }

  async upsertToolResultMessage(params: { turnId: string; roomId: string; toolResponses: any[] }) {
    const existing = await prisma.chatMessage.findFirst({
      where: {
        turnId: params.turnId,
        senderId: 'system_tool'
      },
      orderBy: { createdAt: 'asc' }
    })

    if (existing) {
      const metadata = getJsonObject(existing.metadata) || {}
      // A turn that answers a denial can run other tools. Their results don't replace the denial.
      const answers = (Array.isArray(metadata.toolResponse) ? metadata.toolResponse : []).filter(
        (part: any) =>
          part?.type === 'tool-approval-response' &&
          !params.toolResponses.some(({ toolCallId }) => toolCallId === part.toolCallId)
      )

      return await prisma.chatMessage.update({
        where: { id: existing.id },
        data: {
          content: '',
          metadata: {
            ...metadata,
            toolResponse: [...answers, ...params.toolResponses]
          } as any
        }
      })
    }

    return await prisma.chatMessage.create({
      data: {
        content: '',
        roomId: params.roomId,
        senderId: 'system_tool',
        seen: {},
        turnId: params.turnId,
        metadata: {
          toolResponse: params.toolResponses
        } as any
      }
    })
  }

  async startLlmUsage(turnId: string, userId: string, promptPreview: string) {
    return await prisma.llmUsage.create({
      data: {
        userId,
        turnId,
        provider: 'gemini',
        model: 'pending',
        operation: 'chat_turn_start',
        entityType: 'ChatTurn',
        entityId: turnId,
        success: false,
        errorType: 'IN_PROGRESS',
        errorMessage: 'Chat turn execution started.',
        promptPreview: promptPreview.substring(0, 500),
        responsePreview: ''
      }
    })
  }

  async findRecoverableTurnForRoom(roomId: string) {
    return await prisma.chatTurn.findFirst({
      where: {
        roomId,
        status: CHAT_TURN_STATUS.INTERRUPTED
      },
      orderBy: { createdAt: 'desc' }
    })
  }

  async findLatestTurnForMessage(userMessageId: string) {
    return await prisma.chatTurn.findFirst({
      where: {
        userMessageId
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        status: true,
        userMessageId: true
      }
    })
  }

  /**
   * Rebuilds the history of a turn that is about to run, because the turns queued ahead of it may
   * have finished after it was submitted. Returns null when the saved history has to be used: it
   * was already rebuilt by an earlier attempt, or the triggering message no longer exists.
   */
  async resolveExecutionRequest(turn: {
    roomId: string
    userMessageId: string
    metadata?: Prisma.JsonValue | null
  }) {
    const request = getJsonObject(this.getTurnMetadata(turn).request)
    if (!request || request.historyResolvedAt) return null

    const { messages: savedMessages, lastMessageId } = this.getRequestSnapshot(turn)
    const triggerId = lastMessageId || turn.userMessageId
    const history = await this.buildStableRequestMessages(turn.roomId, triggerId)
    if (history.at(-1)?.id !== triggerId) return null

    const savedTrigger = savedMessages.at(-1)
    return toPrismaInputJsonValue({
      ...request,
      messages: savedTrigger?.id === triggerId ? [...history.slice(0, -1), savedTrigger] : history,
      historyResolvedAt: new Date().toISOString()
    })
  }

  async buildStableRequestMessages(
    roomId: string,
    lastMessageId: string,
    limit = 25,
    client: Prisma.TransactionClient = prisma
  ) {
    const tailTake = Math.max(limit * 4, 100)
    const select = {
      id: true,
      createdAt: true,
      senderId: true,
      content: true,
      files: true,
      replyToId: true,
      turnId: true,
      metadata: true,
      turn: {
        select: {
          id: true,
          userMessageId: true,
          status: true,
          failureReason: true,
          startedAt: true,
          finishedAt: true
        }
      }
    } as const

    let rawMessages = await client.chatMessage.findMany({
      where: { roomId },
      orderBy: { createdAt: 'desc' },
      take: tailTake,
      select
    })

    if (
      rawMessages.length === tailTake &&
      !rawMessages.some((message) => message.id === lastMessageId)
    ) {
      const trigger = await client.chatMessage.findUnique({
        where: { id: lastMessageId },
        select: { createdAt: true }
      })
      if (trigger) {
        const upToTrigger = await client.chatMessage.findMany({
          where: { roomId, createdAt: { lte: trigger.createdAt } },
          orderBy: { createdAt: 'desc' },
          take: tailTake,
          select
        })
        const byId = new Map<string, (typeof rawMessages)[number]>()
        for (const msg of [...upToTrigger, ...rawMessages]) {
          byId.set(msg.id, msg)
        }
        rawMessages = Array.from(byId.values())
      }
    }

    const roomMessages = [...rawMessages].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    )

    // A turn's answer belongs right after its own question, even when it was saved after later
    // questions were already queued.
    const indexById = new Map(roomMessages.map((message, index) => [message.id, index]))
    const position = (message: (typeof roomMessages)[number]) =>
      indexById.get(message.turn?.userMessageId ?? message.id) ?? indexById.get(message.id)!
    const triggerPosition = indexById.get(lastMessageId)
    const orderedMessages = roomMessages
      .filter(
        (message) =>
          triggerPosition === undefined ||
          message.id === lastMessageId ||
          position(message) < triggerPosition
      )
      .sort((a, b) => position(a) - position(b))

    const finishedMessages = orderedMessages.filter((message) => {
      if (message.id === lastMessageId) {
        return true
      }

      if (shouldExcludeAssistantMessageFromHistory(message)) {
        return false
      }

      if (!message.turn) {
        return true
      }

      return !isActiveChatTurnStatus(message.turn.status)
    })

    const stableMessages = dropRetriedAttempts(finishedMessages)
    const recentMessages = await attachTurnSkillSelections(stableMessages.slice(-limit), client)
    const messages = [...stableMessages.slice(0, -limit), ...recentMessages]
    const quotedMessages = await this.findQuotedMessages(
      roomId,
      recentMessages,
      rawMessages,
      client
    )
    const history = expandStoredChatMessages(messages).map((expanded, index) => {
      const { metadata: storedMetadata, replyToId } = messages[index]!
      const keptAdditions = findKeptAdditions(storedMetadata)
      const quoted = expanded.role === 'user' && replyToId && quotedMessages.get(replyToId)
      const replyNote = quoted ? buildReplyNote(quoted) : null
      const notes = [
        replyNote,
        expanded.role === 'user' ? buildKeptChangesNote(storedMetadata) : null
      ].flatMap((text) => (text ? [{ type: 'text', text }] : []))
      if (notes.length === 0 && keptAdditions.length === 0) return expanded
      return {
        ...expanded,
        ...(notes.length > 0 ? { parts: [...(expanded.parts || []), ...notes] } : {}),
        metadata: {
          ...expanded.metadata,
          // For the router, which reads only what the athlete wrote.
          ...(replyNote ? { replyNote } : {}),
          // The turn executor asks the athlete before these tools add another entry.
          ...(keptAdditions.length > 0 ? { keptAdditions } : {})
        }
      }
    })
    return truncateMessages(history, limit)
  }

  /** The messages that these ones reply to. `loaded` are messages of the room that were just read. */
  private async findQuotedMessages(
    roomId: string,
    messages: { replyToId: string | null }[],
    loaded: { id: string; senderId: string; content: string; metadata: Prisma.JsonValue }[],
    client: Prisma.TransactionClient
  ) {
    const ids = new Set(messages.flatMap(({ replyToId }) => (replyToId ? [replyToId] : [])))
    const quoted = new Map(
      loaded.filter(({ id }) => ids.has(id)).map((message) => [message.id, message])
    )
    const missingIds = [...ids].filter((id) => !quoted.has(id))
    if (missingIds.length > 0) {
      const older = await client.chatMessage.findMany({
        where: { roomId, id: { in: missingIds } },
        select: { id: true, senderId: true, content: true, metadata: true }
      })
      older.forEach((message) => quoted.set(message.id, message))
    }
    return quoted
  }

  private async recoverTurn(
    turn: Awaited<ReturnType<typeof prisma.chatTurn.findFirst>> & {
      messages?: any[]
      toolExecutions?: any[]
    },
    now: Date,
    reason: 'heartbeat_timeout',
    requireStaleHeartbeat = false,
    recoveryClaimant = 'unknown'
  ) {
    if (!turn) return 'skipped' as const

    const locale = await getChatAnswerLocale(turn.userId)
    const metadata = this.getTurnMetadata(turn)
    const recoveryAttempts = Number(metadata.recoveryAttempts || 0)
    const {
      confirmation: savedChangeConfirmation,
      hasUncertainMutation,
      hasSavedChange
    } = resolveSavedChange(turn.toolExecutions || [], locale)
    const shouldCompleteFromMutation = savedChangeConfirmation !== null
    const shouldRequeue =
      !shouldCompleteFromMutation &&
      !hasUncertainMutation &&
      !hasSavedChange &&
      recoveryAttempts < this.maxRecoveryAttempts
    const interruptionReason = hasUncertainMutation
      ? 'Turn interrupted because a mutating tool may have completed during worker restart.'
      : hasSavedChange
        ? 'Turn interrupted after some of its changes were saved.'
        : 'Turn interrupted after recovery attempts were exhausted.'
    const activeStatuses = [
      CHAT_TURN_STATUS.RECEIVED,
      CHAT_TURN_STATUS.RUNNING,
      CHAT_TURN_STATUS.STREAMING,
      CHAT_TURN_STATUS.WAITING_FOR_TOOLS
    ]
    const cutoff = new Date(now.getTime() - CHAT_TURN_HEARTBEAT_TIMEOUT_MS)

    const result = await prisma.$transaction(async (tx) => {
      const claimed = await tx.chatTurn.updateMany({
        where: {
          id: turn.id,
          status: { in: activeStatuses },
          ...(requireStaleHeartbeat
            ? {
                OR: [
                  { lastHeartbeatAt: { lt: cutoff } },
                  { lastHeartbeatAt: null, createdAt: { lt: cutoff } }
                ]
              }
            : {})
        },
        data: shouldRequeue
          ? {
              status: CHAT_TURN_STATUS.QUEUED,
              runId: null,
              startedAt: null,
              finishedAt: null,
              failureReason: null,
              lastHeartbeatAt: now,
              metadata: this.mergeTurnMetadata(turn, {
                recoveryAttempts: recoveryAttempts + 1,
                recoveryReason: reason,
                previousRunId: turn.runId,
                recoveryClaimant,
                deploymentId: getDeploymentIdentity(),
                executionPhase: 'queued_for_recovery',
                timeoutReason: null,
                finishedAt: null
              })
            }
          : {
              status: shouldCompleteFromMutation
                ? CHAT_TURN_STATUS.COMPLETED
                : CHAT_TURN_STATUS.INTERRUPTED,
              runId: null,
              finishedAt: now,
              failureReason: shouldCompleteFromMutation ? null : interruptionReason,
              lastHeartbeatAt: now,
              metadata: this.mergeTurnMetadata(turn, {
                recoveryAttempts,
                recoveryReason: reason,
                previousRunId: turn.runId,
                recoveryClaimant,
                deploymentId: getDeploymentIdentity(),
                executionPhase: shouldCompleteFromMutation
                  ? 'recovered_from_completed_mutation'
                  : hasUncertainMutation
                    ? 'recovery_blocked_by_started_mutation'
                    : 'recovery_exhausted',
                timeoutReason: CHAT_TURN_TIMEOUT_REASON.HEARTBEAT_TIMEOUT,
                finishedAt: now.toISOString()
              })
            }
      })

      if (claimed.count === 0) return 'skipped' as const

      const draft = turn.messages?.[0]
      if (draft) {
        const draftMetadata = ((draft.metadata as any) || {}) as Record<string, any>
        const terminalMessage =
          savedChangeConfirmation !== null
            ? withConfirmation(draft.content, savedChangeConfirmation)
            : typeof draft.content === 'string' && draft.content.trim()
              ? draft.content
              : answerText(locale, 'chat_not_finished')
        await tx.chatMessage.update({
          where: { id: draft.id },
          data: {
            content: shouldRequeue ? ' ' : terminalMessage,
            metadata: {
              ...draftMetadata,
              isDraft: shouldRequeue,
              turnStatus: shouldRequeue
                ? CHAT_TURN_STATUS.QUEUED
                : shouldCompleteFromMutation
                  ? CHAT_TURN_STATUS.COMPLETED
                  : CHAT_TURN_STATUS.INTERRUPTED,
              interrupted: !shouldRequeue && !shouldCompleteFromMutation,
              failureReason:
                shouldRequeue || shouldCompleteFromMutation ? null : interruptionReason,
              timeoutReason: shouldRequeue ? null : CHAT_TURN_TIMEOUT_REASON.HEARTBEAT_TIMEOUT,
              hideUntilContent: shouldRequeue,
              hiddenBecauseEmptyFailure: false,
              recoveryAttempts: shouldRequeue ? recoveryAttempts + 1 : recoveryAttempts
            } as any
          }
        })
      }

      await tx.chatTurnEvent.create({
        data: {
          turnId: turn.id,
          type: shouldRequeue
            ? CHAT_TURN_EVENT_TYPE.SLOW_RESPONSE
            : shouldCompleteFromMutation
              ? CHAT_TURN_EVENT_TYPE.TURN_COMPLETED
              : CHAT_TURN_EVENT_TYPE.TURN_INTERRUPTED,
          data: shouldRequeue
            ? {
                reason: 'turn_requeued_for_recovery',
                recoveryReason: reason,
                recoveryAttempt: recoveryAttempts + 1,
                previousRunId: turn.runId,
                recoveryClaimant,
                deploymentId: getDeploymentIdentity()
              }
            : {
                reason: shouldCompleteFromMutation
                  ? 'recovered_from_completed_mutation'
                  : hasUncertainMutation
                    ? 'recovery_blocked_by_started_mutation'
                    : 'recovery_attempts_exhausted',
                recoveryReason: reason,
                recoveryAttempts,
                previousRunId: turn.runId,
                recoveryClaimant,
                deploymentId: getDeploymentIdentity()
              }
        }
      })

      await tx.llmUsage.updateMany({
        where: {
          turnId: turn.id,
          operation: 'chat_turn_start',
          errorType: 'IN_PROGRESS'
        },
        data: {
          success: shouldCompleteFromMutation,
          errorType: shouldRequeue
            ? 'RECOVERED'
            : shouldCompleteFromMutation
              ? 'RECOVERED_COMPLETED_MUTATION'
              : 'INTERRUPTED',
          errorMessage: shouldRequeue
            ? `Chat turn requeued after ${reason}.`
            : shouldCompleteFromMutation
              ? 'Recovered from a persisted completed mutation.'
              : interruptionReason,
          durationMs:
            turn.startedAt instanceof Date
              ? Math.max(0, now.getTime() - turn.startedAt.getTime())
              : Math.max(0, now.getTime() - turn.createdAt.getTime())
        }
      })

      return shouldRequeue
        ? ('requeued' as const)
        : shouldCompleteFromMutation
          ? ('completed' as const)
          : ('interrupted' as const)
    })

    // Recovery telemetry previously only landed in ChatTurnEvent rows (DB-only, no
    // alerting/searchability). Surface it to Sentry/console so a recurrence is
    // diagnosable without depending on docker log retention (see CW-295).
    if (result === 'requeued' || result === 'interrupted') {
      const elapsedMs =
        turn.startedAt instanceof Date
          ? now.getTime() - turn.startedAt.getTime()
          : now.getTime() - turn.createdAt.getTime()
      const logPayload = {
        turnId: turn.id,
        roomId: turn.roomId,
        userId: turn.userId,
        recoveryReason: reason,
        recoveryAttempts,
        recoveryClaimant,
        previousRunId: turn.runId,
        deploymentId: getDeploymentIdentity(),
        elapsedMs,
        hasUncertainMutation
      }

      if (result === 'interrupted') {
        console.error('[ChatTurn] Turn interrupted after recovery attempts exhausted.', logPayload)
        Sentry.captureMessage('ChatTurn heartbeat-timeout recovery exhausted', {
          level: 'warning',
          tags: { turnId: turn.id, recoveryReason: reason },
          extra: logPayload
        })
      } else {
        console.warn('[ChatTurn] Turn requeued after heartbeat timeout.', logPayload)
      }
    }

    return result
  }

  /**
   * Gives up a running turn of a process that is about to end, so that `recoverStaleTurns` of
   * another copy takes it `delayMs` from now instead of after the whole heartbeat timeout. The
   * delay must outlast the process: a tool that it still starts then counts for the recovery.
   */
  async handOverTurn(turnId: string, runId: string | null, delayMs: number) {
    if (!runId) return
    await prisma.chatTurn.updateMany({
      where: {
        id: turnId,
        runId,
        status: {
          in: [
            CHAT_TURN_STATUS.RECEIVED,
            CHAT_TURN_STATUS.RUNNING,
            CHAT_TURN_STATUS.STREAMING,
            CHAT_TURN_STATUS.WAITING_FOR_TOOLS
          ]
        }
      },
      data: {
        // Another id ends the ownership of the process that still runs the turn.
        runId: `${runId}:handed-over`,
        lastHeartbeatAt: new Date(Date.now() - CHAT_TURN_HEARTBEAT_TIMEOUT_MS + delayMs)
      }
    })
  }

  async recoverStaleTurns(now = new Date(), recoveryClaimant = 'unknown') {
    const cutoff = new Date(now.getTime() - CHAT_TURN_HEARTBEAT_TIMEOUT_MS)
    const turns = await prisma.chatTurn.findMany({
      where: {
        status: {
          in: [
            CHAT_TURN_STATUS.RECEIVED,
            CHAT_TURN_STATUS.RUNNING,
            CHAT_TURN_STATUS.STREAMING,
            CHAT_TURN_STATUS.WAITING_FOR_TOOLS
          ]
        },
        OR: [
          { lastHeartbeatAt: { lt: cutoff } },
          { lastHeartbeatAt: null, createdAt: { lt: cutoff } }
        ]
      },
      include: {
        messages: {
          where: { senderId: 'ai_agent' },
          orderBy: { createdAt: 'desc' },
          take: 1
        },
        toolExecutions: {
          where: { status: { in: ['STARTED', 'COMPLETED', 'FAILED'] } },
          orderBy: { createdAt: 'asc' },
          select: { status: true, toolName: true, result: true }
        }
      }
    })

    let recoveredCount = 0
    let requeuedAny = false
    for (const turn of turns) {
      const result = await this.recoverTurn(turn, now, 'heartbeat_timeout', true, recoveryClaimant)
      if (result !== 'skipped') recoveredCount += 1
      if (result === 'requeued') requeuedAny = true
    }

    if (requeuedAny) {
      void publishRealtimeSignal(CHAT_TURN_QUEUED_SIGNAL)
    }

    return recoveredCount
  }

  canResumeTurn(status?: string | null) {
    return shouldResumeTurn(status)
  }

  isPendingStatus(status?: string | null) {
    return isActiveChatTurnStatus(status)
  }
}

export const chatTurnService = new ChatTurnService()
