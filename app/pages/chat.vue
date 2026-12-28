<script setup lang="ts">
  import {
    ref,
    computed,
    onMounted,
    onBeforeUnmount,
    defineAsyncComponent,
    watch,
    nextTick,
    provide
  } from 'vue'
  import { useTranslate } from '@tolgee/vue'
  import { useNow } from '@vueuse/core'
  import { chatRoomName } from '~/utils/stored-texts'
  import { Chat } from '@ai-sdk/vue'
  import { DefaultChatTransport } from 'ai'
  import ChatSidebar from '~/components/chat/ChatSidebar.vue'
  import ChatMessageList from '~/components/chat/ChatMessageList.vue'
  import ChatInput from '~/components/chat/ChatInput.vue'
  import { createLatestRequest } from '~/utils/latest-request'
  import {
    areMessageListsEquivalent,
    buildSystemNotice,
    findApprovalAnswer,
    findUnprocessedAnswerId,
    getApprovalFailure
  } from '~/utils/chat-message-state'
  import {
    applyChatTextDelta,
    applyChatTurnStatus,
    hasActiveChatTurn,
    hasVisibleActiveAnswer,
    isActiveTurnStatus,
    isTerminalTurnStatus,
    mergeLoadedMessages,
    mergeRealtimeMessage,
    type ChatTextDelta
  } from '~/utils/chat-realtime-merge'
  import {
    chatOutgoingClearings,
    clearChatOutgoingQueue,
    createChatSendAttemptTracker,
    dispatchChatOutgoing,
    getChatRetryDelay,
    isChatQuotaError,
    isRefusedChatSend,
    isStaleChatOutgoing,
    loadChatOutgoingQueue,
    removeStoredChatOutgoing,
    storeChatOutgoingQueue
  } from '~/utils/chat-outgoing-queue'

  const { serverError, errorText, serverText } = useServerMessage()

  const { t } = useTranslate('chat')
  const { formatLocalizedDate } = useLocalizedDate()

  const DashboardTriggerMonitorButton = defineAsyncComponent(
    () => import('~/components/dashboard/TriggerMonitorButton.vue')
  )

  definePageMeta({
    middleware: 'auth'
  })

  useHead({
    title: computed(() => t.value('page_meta_title')),
    meta: [
      {
        name: 'description',
        content: computed(() => t.value('page_meta_description'))
      }
    ]
  })

  // State
  const currentRoomId = ref('')
  const loadingMessages = ref(true)
  const messagesLoadError = ref<string | null>(null)
  const roomsLoadError = ref<string | null>(null)
  const rooms = ref<any[]>([])
  const loadingRooms = ref(true)
  const chatSidebarRef = ref<{ open: () => void; close: () => void } | null>(null)
  const { text: input, append: appendToDraft, clear: clearDrafts } = useChatDrafts(currentRoomId)
  const chatInputRef = ref<any>(null)
  const toast = useToast()
  const editingMessage = ref<any | null>(null)
  const editingContent = ref('')
  const savingEditedMessage = ref(false)
  const chatViewportHeight = ref('100dvh')
  // The on-screen keyboard covers the "Viewing as" bar, so the chat needs no room for it then.
  const keyboardOpen = ref(false)
  let visualViewportListener: (() => void) | null = null
  let previousDocumentOverflow = ''
  let previousBodyOverflow = ''
  let turnPollingTimer: ReturnType<typeof setInterval> | null = null
  let turnPollingGraceUntil = 0
  let chatWs: WebSocket | null = null
  let hasConnectedChatWsOnce = false
  let chatWsReconnectTimer: ReturnType<typeof setTimeout> | null = null
  let chatWsPingTimer: ReturnType<typeof setInterval> | null = null
  const slowTurnNoticeIds = new Set<string>()
  const queueReconcileTimersByRoom: Record<string, ReturnType<typeof setTimeout> | undefined> = {}
  const terminalSyncTimersByRoom: Record<string, ReturnType<typeof setTimeout> | undefined> = {}
  const approvalSyncTimersByRoom: Record<string, ReturnType<typeof setInterval> | undefined> = {}
  let chatPageActive = true
  const loadMessagesInFlight: Record<string, boolean> = {}
  const loadMessagesPending: Record<string, boolean> = {}
  const isRealtimeConnected = ref(false)
  const lastChatRealtimeEventAt = ref(0)
  const awaitingTurnStart = ref(false)
  let awaitingTurnSince = 0
  // Messages on their way to the server: a reload that started earlier doesn't have them yet.
  const unsavedMessageRooms = new Map<string, string>()
  type QueuedAttachment = {
    url: string
    mediaType: string
    filename?: string
  }
  type QueuedOutgoingMessage = {
    id: string
    accountId: string
    roomId: string
    text: string
    attachments: QueuedAttachment[]
    createdAt: Date
    /** Sent directly, and only kept until it has arrived. The chat already shows it. */
    sending?: boolean
    failed?: boolean
    attempts?: number
  }
  type ChatRoomStateSnapshot = {
    latestMessageId: string | null
    latestMessageCreatedAt: string | null
    latestMessageUpdatedAt: string | null
    latestMessageSenderId: string | null
    activeTurnId: string | null
    activeTurnStatus: string | null
    activeTurnUpdatedAt: string | null
    hasAssistantMessage: boolean
  }
  const queueDispatchInFlightByRoom = ref<Record<string, boolean>>({})
  const roomStateSignaturesByRoom = ref<Record<string, string>>({})

  // Reuse auth state instead of firing a redundant /api/auth/session request
  const { data: session } = useAuth()
  const coachingStore = useCoachingStore()
  const accountId = computed(() => {
    const userId = (session.value?.user as any)?.id
    return userId ? `${userId}:${coachingStore.actingAsUserId || ''}` : ''
  })
  const queuedOutgoingByRoom = ref<Record<string, QueuedOutgoingMessage[]>>(
    loadChatOutgoingQueue(accountId.value)
  )

  const { refresh: refreshRuns } = useUserRuns()
  const { showQuotaPaywall, getOperationQuota, getQuotaForOperation, useOperationLockState } =
    useQuotaPaywall()
  const now = useNow({ interval: 60_000 })
  const { locked: isChatLimitReached } = useOperationLockState('chat')
  const { formatRelative } = useCoachingRelativeTime()

  async function handleChatQuotaExceeded() {
    const quota = await getOperationQuota('chat')
    await showQuotaPaywall({
      operation: 'chat',
      title: t.value('quota_paywall_title'),
      featureTitle: t.value('quota_paywall_feature'),
      reason: 'quota_exceeded',
      quota
    })
  }

  /** Stands below the chat for as long as the allowance is used up, also after a reload. */
  const quotaNotice = computed(() => {
    const quota = getQuotaForOperation('chat')
    // `now` keeps the time left up to date. A quota that could not be read allows everything.
    if (!now.value || !isChatLimitReached.value || quota?.allowed !== false) return null
    return buildSystemNotice(
      'quota_exceeded',
      t.value('quota_notice', {
        time: quota.resetsAt ? formatRelative(quota.resetsAt) : t.value('quota_soon')
      })
    )
  })
  const userStore = useUserStore()
  const { trackChatSessionStart, trackChatError } = useAnalytics()

  // At once, because the page can be reloaded while the message is on its way.
  watch(queuedOutgoingByRoom, storeChatOutgoingQueue, { flush: 'sync' })
  // After signing out the page stays for a moment, and a send that fails then must store nothing.
  watch(chatOutgoingClearings, () => (queuedOutgoingByRoom.value = {}), { flush: 'sync' })

  const route = useRoute()
  const router = useRouter()

  const outgoingSendAttempts = createChatSendAttemptTracker()

  // Initialize Chat class
  const chat = new Chat({
    transport: new DefaultChatTransport({
      api: '/api/chat/messages',
      body: () => ({
        roomId: currentRoomId.value
      }),
      // The server has the history, so only the new message is sent.
      prepareSendMessagesRequest: ({ body, messages }) => ({
        body: { ...body, messages: messages.slice(-1) }
      })
    }),
    onFinish: async ({ isError }) => {
      // The sender deals with errors. Going on here would send a refused message again and again.
      if (isError) return
      const finishedRoomId = outgoingSendAttempts.roomId || currentRoomId.value
      if (!chatPageActive || finishedRoomId !== currentRoomId.value) return
      refreshRuns()
      if (currentRoomId.value) {
        await loadMessages(currentRoomId.value, { silent: true })
        if (!chatPageActive || finishedRoomId !== currentRoomId.value) return
        restartTurnPolling({ forceForMs: 15000 })
        void processQueuedMessagesForRoom(currentRoomId.value)
      }
    },
    onError: (error) => {
      const errorRoomId = outgoingSendAttempts.roomId || currentRoomId.value
      outgoingSendAttempts.onError(error)
      // A send finishing in another room must not reset the current composer.
      if (errorRoomId === currentRoomId.value) awaitingTurnStart.value = false

      // Track chat error
      trackChatError(error.message || 'unknown')

      // Handle Quota Exceeded (429)
      if (isChatQuotaError(error)) {
        if (errorRoomId === currentRoomId.value) void handleChatQuotaExceeded()
        return
      }

      if (error.message && error.message.includes('No tool invocation found')) {
        console.warn(
          '[Chat] Suppressing expected tool invocation error. Refreshing chat to get response.'
        )
        // The backend executed successfully, but the frontend stream parser got confused.
        // We can just reload the messages to show the result.
        setTimeout(() => {
          if (chatPageActive && errorRoomId === currentRoomId.value) loadMessages(errorRoomId)
        }, 1000)
        return
      }
      console.error('[Chat] onError triggered:', error)
      console.error('[Chat] Error Stack:', error.stack)
    }
  })

  const sanitizeDisplayMessage = (message: any) => {
    const sanitizeText = (value: unknown) => {
      if (typeof value !== 'string') return ''
      return /^(undefined)+$/.test(value) ? '' : value
    }

    const parts = Array.isArray(message?.parts)
      ? message.parts
          .map((part: any) =>
            part?.type === 'text'
              ? {
                  ...part,
                  text: sanitizeText(part.text)
                }
              : part
          )
          .filter((part: any) => part?.type !== 'text' || part.text)
      : []

    const sanitizedContent = sanitizeText(message?.content)
    const hasMeaningfulText = sanitizedContent.trim().length > 0
    const hasRenderableParts = parts.length > 0

    if (
      message?.role === 'assistant' &&
      !message?.metadata?.turnId &&
      !hasMeaningfulText &&
      !hasRenderableParts
    ) {
      return null
    }

    return {
      ...message,
      content: sanitizedContent,
      parts
    }
  }
  const chatStatus = computed(() => chat.status)
  const getQueuedOutgoingMessages = (roomId: string) =>
    roomId ? queuedOutgoingByRoom.value[roomId] || [] : []
  const queuedOutgoingMessages = computed(() =>
    getQueuedOutgoingMessages(currentRoomId.value).filter((message) => !message.sending)
  )
  const queuedMessageCount = computed(() => queuedOutgoingMessages.value.length)
  const serializeRoomState = (state: ChatRoomStateSnapshot | null | undefined) =>
    JSON.stringify(state || null)
  const serializePollableRoomState = (state: ChatRoomStateSnapshot | null | undefined) => {
    if (!state) return 'null'
    const { activeTurnUpdatedAt: _activeTurnUpdatedAt, ...pollableState } = state
    return JSON.stringify(pollableState)
  }
  const setRoomStateSignature = (roomId: string, signature: string) => {
    roomStateSignaturesByRoom.value = {
      ...roomStateSignaturesByRoom.value,
      [roomId]: signature
    }
  }
  const getRoomStateSignature = (roomId: string) =>
    roomId ? roomStateSignaturesByRoom.value[roomId] || '' : ''
  const getPollableRoomStateSignature = (roomId: string) => {
    const raw = getRoomStateSignature(roomId)
    if (!raw) return ''
    try {
      return serializePollableRoomState(JSON.parse(raw) as ChatRoomStateSnapshot)
    } catch {
      return ''
    }
  }
  const buildRoomStateFromMessages = (messages: any[]): ChatRoomStateSnapshot => {
    const latestUpdatedMessage = [...messages].sort(
      (left, right) =>
        new Date(
          right?.updatedAt || right?.metadata?.updatedAt || right?.createdAt || 0
        ).getTime() -
        new Date(left?.updatedAt || left?.metadata?.updatedAt || left?.createdAt || 0).getTime()
    )[0]
    const activeAssistantTurn = [...messages]
      .reverse()
      .find((message) => isActiveTurnStatus(message?.metadata?.turnStatus))

    return {
      latestMessageId: latestUpdatedMessage?.id || null,
      latestMessageCreatedAt: latestUpdatedMessage?.createdAt
        ? new Date(latestUpdatedMessage.createdAt).toISOString()
        : null,
      latestMessageUpdatedAt:
        latestUpdatedMessage?.updatedAt || latestUpdatedMessage?.metadata?.updatedAt || null,
      latestMessageSenderId: latestUpdatedMessage?.metadata?.senderId || null,
      activeTurnId: activeAssistantTurn?.metadata?.turnId || null,
      activeTurnStatus: activeAssistantTurn?.metadata?.turnStatus || null,
      activeTurnUpdatedAt: activeAssistantTurn?.metadata?.updatedAt || null,
      hasAssistantMessage: messages.some((message) => message?.role === 'assistant')
    }
  }
  const buildMessageParts = (text: string, attachments: QueuedAttachment[]) => {
    const parts: Array<Record<string, any>> = []

    if (text.trim()) {
      parts.push({ type: 'text', text })
    }

    attachments.forEach((attachment) => {
      if (!attachment?.url || !attachment?.mediaType) return
      parts.push({
        type: 'file',
        url: attachment.url,
        mediaType: attachment.mediaType,
        filename: attachment.filename
      })
    })

    return parts
  }
  const setQueuedOutgoingMessages = (roomId: string, messages: QueuedOutgoingMessage[]) => {
    queuedOutgoingByRoom.value = {
      ...queuedOutgoingByRoom.value,
      [roomId]: messages
    }
  }
  const enqueueOutgoingMessage = (message: QueuedOutgoingMessage) => {
    setQueuedOutgoingMessages(message.roomId, [
      ...getQueuedOutgoingMessages(message.roomId),
      message
    ])
  }
  const setQueueDispatchInFlight = (roomId: string, inFlight: boolean) => {
    queueDispatchInFlightByRoom.value = {
      ...queueDispatchInFlightByRoom.value,
      [roomId]: inFlight
    }
  }
  const clearQueueReconcileTimer = (roomId: string) => {
    const timer = queueReconcileTimersByRoom[roomId]
    if (!timer) return
    clearTimeout(timer)
    queueReconcileTimersByRoom[roomId] = undefined
  }
  let failedRetryTimer: ReturnType<typeof setTimeout> | undefined
  const clearFailedRetryTimer = () => {
    clearTimeout(failedRetryTimer)
    failedRetryTimer = undefined
  }
  const clearTerminalSyncTimer = (roomId: string) => {
    const timer = terminalSyncTimersByRoom[roomId]
    if (!timer) return
    clearTimeout(timer)
    terminalSyncTimersByRoom[roomId] = undefined
  }
  const clearApprovalSyncTimer = (roomId: string) => {
    const timer = approvalSyncTimersByRoom[roomId]
    if (!timer) return
    clearInterval(timer)
    approvalSyncTimersByRoom[roomId] = undefined
  }
  const getLatestAssistantTurnTimestamp = () => {
    const latestAssistant = [...((chat.messages as any[]) || [])]
      .reverse()
      .find((message) => message?.role === 'assistant' && !message?.metadata?.syntheticTyping)

    const rawTimestamp =
      latestAssistant?.updatedAt ||
      latestAssistant?.metadata?.updatedAt ||
      latestAssistant?.createdAt ||
      null

    const timestampMs = rawTimestamp ? new Date(rawTimestamp).getTime() : 0
    return Number.isFinite(timestampMs) ? timestampMs : 0
  }
  const startApprovalSync = (roomId: string, approvalSubmittedAtMs: number) => {
    if (!roomId || roomId !== currentRoomId.value) return

    clearApprovalSyncTimer(roomId)

    const startedAtMs = Date.now()
    approvalSyncTimersByRoom[roomId] = setInterval(async () => {
      if (!currentRoomId.value || roomId !== currentRoomId.value) {
        clearApprovalSyncTimer(roomId)
        return
      }

      await loadMessages(roomId, { silent: true })

      const latestAssistantTimestampMs = getLatestAssistantTurnTimestamp()
      const hasFreshAssistantMessage = latestAssistantTimestampMs > approvalSubmittedAtMs
      const turnStillActive =
        awaitingTurnStart.value || hasActiveChatTurn((chat.messages as any[]) || [])

      if (hasFreshAssistantMessage && !turnStillActive) {
        clearApprovalSyncTimer(roomId)
        return
      }

      if (Date.now() - startedAtMs >= 15000) {
        clearApprovalSyncTimer(roomId)
      }
    }, 1200)
  }
  const scheduleTerminalMessageSync = (roomId?: string, delayMs = 150) => {
    if (!roomId || roomId !== currentRoomId.value) return
    clearTerminalSyncTimer(roomId)
    terminalSyncTimersByRoom[roomId] = setTimeout(() => {
      terminalSyncTimersByRoom[roomId] = undefined
      void loadMessages(roomId, { silent: true })
    }, delayMs)
  }
  const scheduleQueueReconcile = (roomId: string, delayMs = 12000) => {
    if (!roomId) return
    clearQueueReconcileTimer(roomId)
    queueReconcileTimersByRoom[roomId] = setTimeout(() => {
      queueReconcileTimersByRoom[roomId] = undefined
      if (!currentRoomId.value || roomId !== currentRoomId.value) return
      void loadMessages(roomId, { silent: true })
    }, delayMs)
  }
  const sendOutgoingMessage = async (message: {
    roomId: string
    id: string
    text: string
    attachments: QueuedAttachment[]
  }) => {
    const parts = buildMessageParts(message.text, message.attachments)
    unsavedMessageRooms.set(message.id, message.roomId)
    await outgoingSendAttempts
      .send(message.roomId, () =>
        (chat as any).sendMessage(
          parts.length > 0
            ? {
                // Reusing the same client-generated id across attempts lets the server
                // recognize a retry of an already-persisted message (see
                // server/api/chat/messages.post.ts) instead of creating a duplicate.
                id: message.id,
                role: 'user',
                parts,
                // The list is sorted by date, so a message without one jumps to the top.
                createdAt: new Date()
              }
            : {
                text: message.text
              },
          { body: { roomId: message.roomId } }
        )
      )
      .catch((error) => {
        // A reload has the message already, so only the reply to the request was lost.
        if (!unsavedMessageRooms.delete(message.id)) return
        // The SDK keeps a message that failed, and would add it again with the next attempt.
        removeChatMessage(message.id)
        throw error
      })
      // The composer is disabled for as long as the SDK holds an error.
      .finally(() => chat.clearError())
    if (!chatPageActive) removeStoredChatOutgoing(message.id)
    if (message.roomId === currentRoomId.value) {
      expectTurnStart()
    } else {
      removeChatMessage(message.id)
      unsavedMessageRooms.delete(message.id)
    }
  }
  const removeChatMessage = (id: string) => {
    chat.messages = (chat.messages as any[]).filter((message) => message.id !== id) as any
  }
  const expectTurnStart = () => {
    // The answer can be faster than the reply to the request that asked for it.
    awaitingTurnStart.value = (chat.messages as any[]).some(
      (message) => unsavedMessageRooms.get(message.id) === currentRoomId.value
    )
    awaitingTurnSince = Date.now()
    restartTurnPolling({ forceForMs: 15000 })
  }
  const returnToComposer = (message: QueuedOutgoingMessage) => {
    chatInputRef.value?.restoreAttachments(message.attachments)
    input.value = [message.text, input.value].filter((text) => text.trim()).join('\n\n')
  }
  // In another room the message stays queued, and returns to the composer once that room is open.
  const isReturnedToComposer = (message: QueuedOutgoingMessage, error: any) =>
    isRefusedChatSend(error) &&
    message.roomId === currentRoomId.value &&
    message.accountId === accountId.value
  const isTurnInProgress = () =>
    awaitingTurnStart.value || hasActiveChatTurn(chat.messages as any[])
  const scheduleFailedRetry = (roomId: string) => {
    if (roomId !== currentRoomId.value) return
    const [failedMessage] = getQueuedOutgoingMessages(roomId)
    const delayMs = failedMessage?.failed ? getChatRetryDelay(failedMessage) : null
    if (delayMs === null) return
    clearFailedRetryTimer()
    failedRetryTimer = setTimeout(() => {
      if (isTurnInProgress()) return scheduleFailedRetry(roomId)
      void processQueuedMessagesForRoom(roomId, { retryFailed: true })
    }, delayMs)
  }
  const processQueuedMessagesForRoom = async (
    roomId: string,
    options: { retryFailed?: boolean } = {}
  ) => {
    if (!chatPageActive || !roomId || roomId !== currentRoomId.value) return
    if (queueDispatchInFlightByRoom.value[roomId]) return
    if (isTurnInProgress()) return

    const nextQueuedMessage = getQueuedOutgoingMessages(roomId)[0]
    if (!nextQueuedMessage || nextQueuedMessage.sending) return
    if (isStaleChatOutgoing(nextQueuedMessage)) {
      // The history tells whether it arrived. If not, it goes back to the message field.
      void loadMessages(roomId, { silent: true })
      return
    }
    if (nextQueuedMessage.failed && !options.retryFailed) return
    clearFailedRetryTimer()

    if (nextQueuedMessage.failed) {
      setQueuedOutgoingMessages(
        roomId,
        getQueuedOutgoingMessages(roomId).map((message) =>
          message.id === nextQueuedMessage.id ? { ...message, failed: false } : message
        )
      )
    }

    setQueueDispatchInFlight(roomId, true)

    await dispatchChatOutgoing(nextQueuedMessage, {
      queued: true,
      getQueued: getQueuedOutgoingMessages,
      setQueued: setQueuedOutgoingMessages,
      send: () =>
        sendOutgoingMessage({
          roomId,
          id: nextQueuedMessage.id,
          text: nextQueuedMessage.text,
          attachments: nextQueuedMessage.attachments
        }),
      isRefused: (error) => isReturnedToComposer(nextQueuedMessage, error),
      sent: () => {
        scheduleQueueReconcile(roomId)
      },
      failed: (error) => {
        if (roomId === currentRoomId.value) awaitingTurnStart.value = false
        if (isReturnedToComposer(nextQueuedMessage, error)) returnToComposer(nextQueuedMessage)
        else scheduleFailedRetry(roomId)
        if (isChatQuotaError(error)) return
        toast.add({
          title: t.value('toast_send_failed'),
          description: errorText(error) || t.value('toast_send_queued_failed'),
          color: 'error'
        })
      },
      settled: () => {
        setQueueDispatchInFlight(roomId, false)
      }
    })
    // After a refused message the next one still has to go out.
    void processQueuedMessagesForRoom(roomId)
  }
  const sanitizedDisplayCache = new WeakMap<object, any>()
  const sanitizeDisplayMessageCached = (message: any) => {
    if (!message || typeof message !== 'object') return sanitizeDisplayMessage(message)
    if (sanitizedDisplayCache.has(message)) return sanitizedDisplayCache.get(message)
    const sanitized = sanitizeDisplayMessage(message)
    sanitizedDisplayCache.set(message, sanitized)
    return sanitized
  }

  const chatMessages = computed(() => {
    // While a queued message is being sent, the chat has it too.
    const queuedIds = new Set(queuedOutgoingMessages.value.map((message) => message.id))
    const sanitizedMessages = (chat.messages as any[])
      .filter((message) => {
        const unsavedRoom = unsavedMessageRooms.get(message.id)
        return !queuedIds.has(message.id) && (!unsavedRoom || unsavedRoom === currentRoomId.value)
      })
      .map((message) => sanitizeDisplayMessageCached(message))
      .filter(Boolean) as any[]
    const queuedMessages = queuedOutgoingMessages.value.map((message) => ({
      id: message.id,
      role: 'user',
      content: message.text,
      parts: buildMessageParts(message.text, message.attachments),
      createdAt: message.createdAt,
      metadata: {
        localOnly: true,
        localQueueState: message.failed ? 'FAILED' : 'QUEUED'
      }
    }))
    const combinedMessages = [...sanitizedMessages, ...queuedMessages].sort(
      (left, right) =>
        new Date(left.createdAt || 0).getTime() - new Date(right.createdAt || 0).getTime()
    )
    const needsTypingPlaceholder =
      awaitingTurnStart.value ||
      (hasActiveChatTurn(chat.messages as any[]) && !hasVisibleActiveAnswer(chat.messages as any[]))

    if (!needsTypingPlaceholder) {
      return quotaNotice.value && !hasActiveChatTurn(chat.messages as any[])
        ? [...combinedMessages, quotaNotice.value]
        : combinedMessages
    }

    return [
      ...combinedMessages,
      {
        id: `typing-${currentRoomId.value || 'room'}`,
        role: 'assistant',
        content: '',
        parts: [],
        createdAt: new Date(),
        metadata: {
          syntheticTyping: true,
          turnStatus: 'STREAMING'
        }
      }
    ]
  })
  const transformStoredMessage = (msg: any) => {
    let parts: any[] = msg.parts || [{ type: 'text', text: msg.content }]

    // Synthesize tool-approval-request parts from pending approvals stored in metadata.
    // These are tool calls blocked server-side by needsApproval() that the client needs
    // to render as approval UI. Without this, WebSocket-delivered messages never have
    // the part state that ChatMessageContent.vue requires to show ChatToolApproval.
    const pendingApprovals: any[] = msg.metadata?.pendingApprovals || []
    if (pendingApprovals.length > 0) {
      const existingApprovalIds = new Set(
        parts
          .filter(
            (p: any) =>
              p.type === 'tool-approval-request' ||
              (p?.type?.startsWith('tool-') && p?.state === 'approval-requested')
          )
          .map((p: any) => p.approvalId || p.approval?.id || p.toolCallId)
          .filter(Boolean)
      )
      const approvalParts = pendingApprovals
        .filter((a: any) => !existingApprovalIds.has(a.toolCallId))
        .map((a: any) => ({
          type: 'tool-approval-request',
          approvalId: a.toolCallId,
          toolCall: {
            toolName: a.toolName,
            args: a.args
          }
        }))
      if (approvalParts.length > 0) {
        parts = [...parts, ...approvalParts]
      }
    }

    return {
      id: msg.id,
      role: msg.role,
      content: msg.content,
      parts,
      createdAt: new Date(msg.createdAt || msg.metadata?.createdAt || Date.now()),
      metadata: msg.metadata
    }
  }
  const applyAssistantTextDelta = (event: ChatTextDelta & { roomId: string }) => {
    if (!chatPageActive || !event.textDelta || event.roomId !== currentRoomId.value) return
    const nextMessages = applyChatTextDelta(chat.messages as any[], event)
    if (nextMessages === chat.messages) return
    awaitingTurnStart.value = false
    chat.messages = nextMessages as any
  }
  const upsertChatMessage = (message: any) => {
    if (!chatPageActive) return
    const transformedMessage = transformStoredMessage(message)
    const existingMessages = [...(chat.messages as any[])]
    const existingIndex = existingMessages.findIndex((entry) => entry?.id === transformedMessage.id)
    // A late event of the previous answer says nothing about the one that was just asked for.
    if (!isTerminalTurnStatus(existingMessages[existingIndex]?.metadata?.turnStatus)) {
      awaitingTurnStart.value = false
    }

    if (existingIndex >= 0) {
      const nextMessages = [...existingMessages]
      nextMessages[existingIndex] = mergeRealtimeMessage(
        existingMessages[existingIndex],
        transformedMessage
      )
      if (!areMessageListsEquivalent(existingMessages, nextMessages)) {
        chat.messages = nextMessages as any
      }
      if (
        transformedMessage?.role === 'assistant' &&
        isTerminalTurnStatus(transformedMessage?.metadata?.turnStatus)
      ) {
        scheduleTerminalMessageSync(currentRoomId.value)
        clearQueueReconcileTimer(currentRoomId.value)
        void processQueuedMessagesForRoom(currentRoomId.value)
      }
      return
    }

    const nextMessages = [...existingMessages, transformedMessage].sort(
      (left, right) =>
        new Date(left.createdAt || 0).getTime() - new Date(right.createdAt || 0).getTime()
    )
    chat.messages = nextMessages as any

    if (
      transformedMessage?.role === 'assistant' &&
      isTerminalTurnStatus(transformedMessage?.metadata?.turnStatus)
    ) {
      scheduleTerminalMessageSync(currentRoomId.value)
      clearQueueReconcileTimer(currentRoomId.value)
      void processQueuedMessagesForRoom(currentRoomId.value)
    }
  }
  const uiChatStatus = computed(() =>
    hasActiveChatTurn(chat.messages as any[]) || awaitingTurnStart.value ? 'streaming' : 'ready'
  )

  // Form submission handler
  const onSubmit = async (
    payload?:
      | Event
      | string
      | {
          text?: string
          attachments?: Array<{
            url: string
            mediaType: string
            filename?: string
          }>
        }
  ) => {
    if (payload && typeof payload === 'object' && 'preventDefault' in payload)
      payload.preventDefault()

    const submittedText =
      typeof payload === 'string'
        ? payload
        : payload && 'text' in payload
          ? payload.text || ''
          : input.value
    const attachments =
      payload && typeof payload === 'object' && 'attachments' in payload
        ? payload.attachments || []
        : []

    if ((!submittedText?.trim() && attachments.length === 0) || !currentRoomId.value) {
      return
    }

    // Track session start if it's the first message in this room
    if (chat.messages.length === 0 && currentRoomId.value) {
      trackChatSessionStart(currentRoomId.value)
    }

    // From here on the message field belongs to the next message.
    if (input.value === submittedText) input.value = ''

    const outgoingMessage: QueuedOutgoingMessage = {
      id: crypto.randomUUID(),
      accountId: accountId.value,
      roomId: currentRoomId.value,
      text: submittedText,
      attachments,
      createdAt: new Date()
    }

    if (
      awaitingTurnStart.value ||
      hasActiveChatTurn(chat.messages as any[]) ||
      queuedMessageCount.value
    ) {
      enqueueOutgoingMessage(outgoingMessage)
      void processQueuedMessagesForRoom(outgoingMessage.roomId, { retryFailed: true })
    } else {
      awaitingTurnStart.value = true
      awaitingTurnSince = Date.now()
      // Messages typed meanwhile must not overtake this one when it fails.
      setQueueDispatchInFlight(outgoingMessage.roomId, true)
      enqueueOutgoingMessage({ ...outgoingMessage, sending: true })
      await dispatchChatOutgoing(outgoingMessage, {
        queued: true,
        getQueued: getQueuedOutgoingMessages,
        setQueued: setQueuedOutgoingMessages,
        send: () =>
          sendOutgoingMessage({
            roomId: outgoingMessage.roomId,
            id: outgoingMessage.id,
            text: submittedText,
            attachments
          }),
        isRefused: (error) => isReturnedToComposer(outgoingMessage, error),
        sent: () => {},
        failed: (error) => {
          // It stays in the queue, visible and retried under the same id, so a retry can't
          // duplicate a message that reached the server before the client saw the error.
          if (outgoingMessage.roomId === currentRoomId.value) awaitingTurnStart.value = false
          if (isReturnedToComposer(outgoingMessage, error)) returnToComposer(outgoingMessage)
          else scheduleFailedRetry(outgoingMessage.roomId)
          if (isChatQuotaError(error)) return
          toast.add({
            title: t.value('toast_send_failed'),
            description: errorText(error) || t.value('toast_send_failed_desc'),
            color: 'error'
          })
        },
        settled: () => {
          setQueueDispatchInFlight(outgoingMessage.roomId, false)
        }
      })
      void processQueuedMessagesForRoom(outgoingMessage.roomId)
    }
  }

  const pendingApprovalSubmissions = new Set<string>()

  const onToolApproval = async (approval: {
    approvalId: string
    approved: boolean
    result?: string
  }) => {
    const approvalRoomId = currentRoomId.value
    const shownMessages = chat.messages as any[]
    const canAnswerAgain =
      getApprovalFailure(shownMessages, approval.approvalId) !== null ||
      !findApprovalAnswer(shownMessages, approval.approvalId)
    // The server continues with the saved message of an answer that it never carried out.
    const unprocessedId = findUnprocessedAnswerId(shownMessages, approval.approvalId)
    if (!approvalRoomId) return
    if (pendingApprovalSubmissions.has(approval.approvalId) && !canAnswerAgain) return
    pendingApprovalSubmissions.add(approval.approvalId)

    const approvalToolMsg = {
      id: unprocessedId || crypto.randomUUID(),
      role: 'tool',
      content: '',
      parts: [
        {
          type: 'tool-approval-response',
          toolCallId: approval.approvalId,
          approvalId: approval.approvalId,
          approved: approval.approved,
          reason:
            approval.result ||
            (approval.approved ? 'User confirmed action.' : 'User cancelled action.')
        }
      ],
      createdAt: new Date()
    }
    try {
      unsavedMessageRooms.set(approvalToolMsg.id, approvalRoomId)
      await outgoingSendAttempts.send(approvalRoomId, () => {
        chat.messages = [
          ...(chat.messages as any[]).filter((message) => message.id !== approvalToolMsg.id),
          approvalToolMsg
        ] as any
        return (chat as any).sendMessage(undefined, { body: { roomId: approvalRoomId } })
      })
      if (approvalRoomId !== currentRoomId.value) return
      expectTurnStart()
      if (currentRoomId.value) {
        startApprovalSync(currentRoomId.value, approvalToolMsg.createdAt.getTime())
      }
    } catch (error: any) {
      pendingApprovalSubmissions.delete(approval.approvalId)
      unsavedMessageRooms.delete(approvalToolMsg.id)
      chat.clearError()
      chat.messages = (chat.messages as any[]).filter(
        (message) => message.id !== approvalToolMsg.id
      ) as any
      toast.add({
        title: t.value('toast_approval_failed'),
        description: errorText(error) || t.value('toast_approval_failed_desc'),
        color: 'error'
      })
      throw error
    }
  }

  provide('chatToolApproval', onToolApproval)

  const getMessageText = (message: any) => {
    if (typeof message?.content === 'string') return message.content
    if (Array.isArray(message?.parts)) {
      return message.parts
        .filter((part: any) => part?.type === 'text' && typeof part.text === 'string')
        .map((part: any) => part.text)
        .join('')
    }
    return ''
  }

  const openEditMessageInline = (message: any) => {
    if (
      !message ||
      message.role !== 'user' ||
      uiChatStatus.value !== 'ready' ||
      isCurrentRoomReadOnly.value
    )
      return

    editingMessage.value = message
    editingContent.value = getMessageText(message)
  }

  const cancelEditedMessage = (force = false) => {
    if (!force && savingEditedMessage.value) return
    editingMessage.value = null
    editingContent.value = ''
  }

  const saveEditedMessage = async () => {
    if (!editingMessage.value || !currentRoomId.value || savingEditedMessage.value) return

    const content = editingContent.value.trim()
    if (!content) {
      toast.add({
        title: t.value('toast_message_required'),
        description: t.value('toast_message_empty'),
        color: 'error'
      })
      return
    }

    savingEditedMessage.value = true

    try {
      const response = (await ($fetch as any)(`/api/chat/messages/${editingMessage.value.id}`, {
        method: 'PATCH',
        body: {
          roomId: currentRoomId.value,
          content,
          regenerateFromEdit: true
        }
      })) as { regenerateFromEdit?: boolean }

      cancelEditedMessage(true)
      await loadMessages(currentRoomId.value)

      if (response?.regenerateFromEdit) {
        restartTurnPolling({ forceForMs: 15000 })
      }

      toast.add({
        title: t.value('toast_message_updated'),
        description: t.value('toast_message_updated_desc'),
        color: 'success'
      })
    } catch (error: any) {
      if ((error?.statusCode ?? error?.status) === 429) {
        void handleChatQuotaExceeded()
        return
      }
      toast.add({
        title: t.value('toast_edit_failed'),
        description: serverError(error) || t.value('toast_edit_failed_desc'),
        color: 'error'
      })
    } finally {
      savingEditedMessage.value = false
    }
  }
  // Load initial room and messages
  onMounted(async () => {
    if (import.meta.client) {
      previousDocumentOverflow = document.documentElement.style.overflow
      previousBodyOverflow = document.body.style.overflow
      document.documentElement.style.overflow = 'hidden'
      document.body.style.overflow = 'hidden'

      const updateViewportHeight = () => {
        const viewportHeight = window.visualViewport?.height || window.innerHeight
        chatViewportHeight.value = `${Math.round(viewportHeight)}px`
        keyboardOpen.value = window.innerHeight - viewportHeight > 120
      }

      updateViewportHeight()
      window.visualViewport?.addEventListener('resize', updateViewportHeight)
      window.visualViewport?.addEventListener('scroll', updateViewportHeight)
      window.addEventListener('resize', updateViewportHeight)
      visualViewportListener = updateViewportHeight
    }

    connectChatWebSocket()
    await loadChat()
    nextTick(() => {
      chatInputRef.value?.focus()
    })
  })

  onBeforeUnmount(() => {
    if (!import.meta.client) return

    chatPageActive = false

    document.documentElement.style.overflow = previousDocumentOverflow
    document.body.style.overflow = previousBodyOverflow

    if (visualViewportListener) {
      window.visualViewport?.removeEventListener('resize', visualViewportListener)
      window.visualViewport?.removeEventListener('scroll', visualViewportListener)
      window.removeEventListener('resize', visualViewportListener)
      visualViewportListener = null
    }

    stopTurnPolling()
    cleanupChatWebSocket()
    clearFailedRetryTimer()
    Object.keys(queueReconcileTimersByRoom).forEach((roomId) => clearQueueReconcileTimer(roomId))
    Object.keys(approvalSyncTimersByRoom).forEach((roomId) => clearApprovalSyncTimer(roomId))
    Object.keys(terminalSyncTimersByRoom).forEach((roomId) => clearTerminalSyncTimer(roomId))
  })

  function cleanupChatWebSocket() {
    if (chatWsReconnectTimer) {
      clearTimeout(chatWsReconnectTimer)
      chatWsReconnectTimer = null
    }
    if (chatWsPingTimer) {
      clearInterval(chatWsPingTimer)
      chatWsPingTimer = null
    }
    if (chatWs) {
      chatWs.close()
      chatWs = null
    }
    isRealtimeConnected.value = false
  }

  function connectChatWebSocket() {
    if (!import.meta.client || chatWs || !(session.value?.user as any)?.id) {
      return
    }

    isRealtimeConnected.value = false
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    chatWs = new WebSocket(`${protocol}//${window.location.host}/api/websocket`)

    chatWs.onopen = async () => {
      try {
        const { token } = await ($fetch as any)('/api/websocket-token')
        // Left the page meanwhile: a ping timer started now would never be cleared
        if (!chatPageActive) return
        chatWs?.send(JSON.stringify({ type: 'authenticate', token }))

        if (chatWsPingTimer) {
          clearInterval(chatWsPingTimer)
        }
        chatWsPingTimer = setInterval(() => {
          if (chatWs?.readyState === WebSocket.OPEN) {
            chatWs.send('ping')
          }
        }, 30000)
      } catch (error) {
        console.error('[Chat] WebSocket auth failed:', error)
      }
    }

    chatWs.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data)
        if (data.type === 'authenticated') {
          isRealtimeConnected.value = true
          const isReconnect = hasConnectedChatWsOnce
          hasConnectedChatWsOnce = true
          const needsResync =
            isReconnect || awaitingTurnStart.value || hasActiveChatTurn(chat.messages as any[])
          // Skip the redundant message reload right after initial mount (loadChat() just ran),
          // while always resyncing after a reconnect or if a turn is already active.
          if (currentRoomId.value) {
            if (needsResync) {
              void loadMessages(currentRoomId.value, { silent: true })
            }
            void processQueuedMessagesForRoom(currentRoomId.value, { retryFailed: true })
          }
          return
        }
        if (
          data.type === 'chat_assistant_text_delta' &&
          data.roomId === currentRoomId.value &&
          typeof data.textDelta === 'string'
        ) {
          lastChatRealtimeEventAt.value = Date.now()
          applyAssistantTextDelta(data)
          return
        }
        if (
          data.type === 'chat_message_upsert' &&
          data.roomId === currentRoomId.value &&
          data.message
        ) {
          lastChatRealtimeEventAt.value = Date.now()
          upsertChatMessage(data.message)
          return
        }
        if (data.type === 'chat_memory_event' && data.roomId === currentRoomId.value) {
          toast.add({
            title: t.value('toast_memory_updated'),
            description: data.notice ? serverText(data.notice) : t.value('toast_memory_changed'),
            color: 'success'
          })
          if (isMemoryPanelOpen.value) {
            void loadMemoryState()
          }
          return
        }
        if (
          data.type === 'chat_turn_status' &&
          data.roomId === currentRoomId.value &&
          data.turnId
        ) {
          lastChatRealtimeEventAt.value = Date.now()
          if (data.reason === 'slow_response') {
            if (!slowTurnNoticeIds.has(data.turnId)) {
              slowTurnNoticeIds.add(data.turnId)
              toast.add({
                title: t.value('toast_response_delayed'),
                description: t.value('toast_response_delayed_desc'),
                color: 'warning'
              })
            }
            return
          }

          if (isTerminalTurnStatus(data.status)) {
            awaitingTurnStart.value = false
            chat.messages = applyChatTurnStatus(
              chat.messages as any[],
              data.turnId,
              data.status,
              data.failureReason
            ) as any
            if (data.quotaExceeded) {
              void handleChatQuotaExceeded()
            }
            scheduleTerminalMessageSync(currentRoomId.value, 50)
          }
        }
      } catch (error) {
        console.error('[Chat] WebSocket message handling failed:', error)
      }
    }

    chatWs.onclose = () => {
      chatWs = null
      isRealtimeConnected.value = false

      if (chatWsPingTimer) {
        clearInterval(chatWsPingTimer)
        chatWsPingTimer = null
      }

      if (hasActiveChatTurn(chat.messages as any[]) || awaitingTurnStart.value) {
        restartTurnPolling({ forceForMs: 15000 })
      }

      if (import.meta.client && chatPageActive) {
        chatWsReconnectTimer = setTimeout(() => {
          chatWsReconnectTimer = null
          if (chatPageActive) {
            connectChatWebSocket()
          }
        }, 3000)
      }
    }

    chatWs.onerror = () => {
      chatWs?.close()
    }
  }

  function stopTurnPolling() {
    if (turnPollingTimer) {
      clearInterval(turnPollingTimer)
      turnPollingTimer = null
    }
  }

  async function fetchRoomState(roomId: string) {
    return (await ($fetch as any)(`/api/chat/rooms/${roomId}/state`)) as ChatRoomStateSnapshot
  }

  function restartTurnPolling(options?: { forceForMs?: number }) {
    if (!chatPageActive) return
    if (options?.forceForMs && options.forceForMs > 0) {
      turnPollingGraceUntil = Date.now() + options.forceForMs
    }

    stopTurnPolling()
    const activeTurn = hasActiveChatTurn(chat.messages as any[])
    const hasAssistantMessage = (chat.messages as any[]).some(
      (message) => message?.role === 'assistant'
    )
    if (
      !currentRoomId.value ||
      (!activeTurn &&
        !awaitingTurnStart.value &&
        (hasAssistantMessage || Date.now() >= turnPollingGraceUntil))
    ) {
      return
    }

    turnPollingTimer = setInterval(async () => {
      if (!chatPageActive || !currentRoomId.value) {
        stopTurnPolling()
        return
      }

      if (isRealtimeConnected.value && Date.now() - lastChatRealtimeEventAt.value < 5000) return
      if (awaitingTurnStart.value && Date.now() - awaitingTurnSince > 20000) {
        awaitingTurnStart.value = false
        await loadMessages(currentRoomId.value, { silent: true })
      }

      const hadActiveTurnAtPollStart = hasActiveChatTurn(chat.messages as any[])
      let nextHasActiveTurn = hadActiveTurnAtPollStart
      let nextHasAssistantMessage = (chat.messages as any[]).some(
        (message) => message?.role === 'assistant'
      )
      let didReloadMessages = false

      try {
        const roomState = await fetchRoomState(currentRoomId.value)
        const nextSignature = serializePollableRoomState(roomState)

        nextHasActiveTurn = isActiveTurnStatus(roomState.activeTurnStatus)
        nextHasAssistantMessage = roomState.hasAssistantMessage

        if (nextSignature !== getPollableRoomStateSignature(currentRoomId.value)) {
          setRoomStateSignature(currentRoomId.value, serializeRoomState(roomState))
          await loadMessages(currentRoomId.value, { silent: true })
          didReloadMessages = true
          nextHasActiveTurn = hasActiveChatTurn(chat.messages as any[])
          nextHasAssistantMessage = (chat.messages as any[]).some(
            (message) => message?.role === 'assistant'
          )
        } else if (hadActiveTurnAtPollStart && !nextHasActiveTurn) {
          // Force one final sync when a streamed turn settles. This catches cases where
          // the final assistant upsert or approval parts were missed by realtime delivery.
          await loadMessages(currentRoomId.value, { silent: true })
          didReloadMessages = true
          nextHasActiveTurn = hasActiveChatTurn(chat.messages as any[])
          nextHasAssistantMessage = (chat.messages as any[]).some(
            (message) => message?.role === 'assistant'
          )
        }
      } catch (error) {
        console.error('Failed to poll room state:', error)
      }

      if (
        !nextHasActiveTurn &&
        !awaitingTurnStart.value &&
        (nextHasAssistantMessage || Date.now() >= turnPollingGraceUntil)
      ) {
        stopTurnPolling()
        if (didReloadMessages) {
          clearQueueReconcileTimer(currentRoomId.value)
        }
      }
    }, 1500)
  }

  async function loadRooms(selectFirst = true) {
    try {
      if (selectFirst) loadingRooms.value = true
      const known = new Set(rooms.value.map((room) => room.roomId))
      const answer = (await ($fetch as any)('/api/chat/rooms')) as any[]
      // Chats can be created and deleted here while the list is on its way
      const current = new Set(rooms.value.map((room) => room.roomId))
      const listed = new Set(answer.map((room) => room.roomId))
      const created = rooms.value.filter(({ roomId }) => !known.has(roomId) && !listed.has(roomId))
      const loadedRooms = [
        ...created,
        ...answer.filter(({ roomId }) => !known.has(roomId) || current.has(roomId))
      ]
      rooms.value = loadedRooms
      roomsLoadError.value = null

      // Select first room if we don't have a current one
      if (selectFirst && !currentRoomId.value && loadedRooms.length > 0 && loadedRooms[0]) {
        await selectRoom(loadedRooms[0].roomId)
      }
    } catch (err: any) {
      console.error('Failed to load rooms:', err)
      roomsLoadError.value = errorText(err) || t.value('error_load_rooms')
    } finally {
      loadingRooms.value = false
    }
  }

  /** The list shows the last message of a room and the latest room first, as the server sorts it. */
  function updateRoomPreview(roomId: string, messages: any[]) {
    // An answer that has no text yet comes as a single space
    const last = messages.findLast((message) => message.content?.trim() && message.createdAt)
    const room = rooms.value.find((entry) => entry.roomId === roomId)
    if (!last || !room) return
    const index = Math.max(room.index ?? 0, new Date(last.createdAt).getTime())
    if (room.lastMessage?.content === last.content && room.index === index) return

    const updated = {
      ...room,
      index,
      lastMessage: { ...room.lastMessage, content: last.content, senderId: last.metadata?.senderId }
    }
    rooms.value = rooms.value
      .map((entry) => (entry === room ? updated : entry))
      .sort((a, b) => (b.index ?? 0) - (a.index ?? 0))
  }

  async function loadMessages(roomId: string, options?: { silent?: boolean }) {
    if (!chatPageActive) return
    const silent = options?.silent ?? false

    // Coalesce concurrent calls: if already inflight for this room, mark pending
    // and let the current call handle the final state.
    if (loadMessagesInFlight[roomId]) {
      loadMessagesPending[roomId] = true
      return
    }

    loadMessagesInFlight[roomId] = true

    try {
      if (!silent) {
        loadingMessages.value = true
      }
      const loadedMessages = (await ($fetch as any)(`/api/chat/messages?roomId=${roomId}`)) as any[]

      if (!chatPageActive || roomId !== currentRoomId.value) return

      updateRoomPreview(roomId, loadedMessages)

      // Transform DB messages to AI SDK format (UIMessage)
      const transformedMessages = loadedMessages.map((msg) => ({
        ...transformStoredMessage(msg),
        updatedAt: msg.updatedAt || msg.metadata?.updatedAt || null
      }))
      const mergedMessages = mergeLoadedMessages(
        chat.messages as any[],
        transformedMessages,
        (message) => unsavedMessageRooms.get(message.id) === roomId
      )

      // Avoid replacing the entire message list when nothing material changed,
      // because that retriggers internal scroll behavior in the chat UI.
      if (!areMessageListsEquivalent(chat.messages as any[], mergedMessages)) {
        chat.messages = mergedMessages as any
      }
      setRoomStateSignature(roomId, serializeRoomState(buildRoomStateFromMessages(mergedMessages)))
      // The question arrives together with the status of its turn, which takes over from here.
      for (const message of transformedMessages) {
        if (message.metadata?.turnId && unsavedMessageRooms.delete(message.id)) {
          awaitingTurnStart.value = false
        }
      }
      // A message can be saved although the reply to its request was lost.
      // Without a turn it still needs the next attempt, which starts one.
      const savedIds = new Set(
        transformedMessages
          .filter((message) => message.metadata?.turnId)
          .map((message) => message.id)
      )
      const queuedMessages = getQueuedOutgoingMessages(roomId)
      const staleMessages = queueDispatchInFlightByRoom.value[roomId]
        ? []
        : queuedMessages.filter(
            (message) => !savedIds.has(message.id) && isStaleChatOutgoing(message)
          )
      const waitingMessages = queuedMessages.filter(
        (message) => !savedIds.has(message.id) && !staleMessages.includes(message)
      )
      if (waitingMessages.length < queuedMessages.length) {
        setQueuedOutgoingMessages(roomId, waitingMessages)
      }
      // One that is in the history already must not be written a second time.
      staleMessages
        .filter((message) => !transformedMessages.some(({ id }) => id === message.id))
        .reverse()
        .forEach(returnToComposer)
      restartTurnPolling()
      void processQueuedMessagesForRoom(roomId)
      messagesLoadError.value = null
    } catch (err: any) {
      console.error('Failed to load messages:', err)
      // The failure of a room that was left, or of a refresh behind a shown chat, hides nothing.
      if (roomId === currentRoomId.value && (!silent || chat.messages.length === 0)) {
        messagesLoadError.value = errorText(err) || t.value('error_load_messages')
      }
    } finally {
      loadMessagesInFlight[roomId] = false
      if (roomId === currentRoomId.value) {
        loadingMessages.value = false
      }
      // If a refresh was requested while we were loading, run one more time
      // to ensure we have the latest state.
      if (loadMessagesPending[roomId]) {
        loadMessagesPending[roomId] = false
        void loadMessages(roomId, { silent: true })
      }
    }
  }

  const failedImageUrls = new Set<string>()

  /** The address of an image expires. Once per address, since the file itself can be missing. */
  function onImageError(url: string) {
    if (failedImageUrls.has(url)) return
    failedImageUrls.add(url)
    void loadMessages(currentRoomId.value, { silent: true })
  }

  async function loadChat() {
    loadingMessages.value = true
    messagesLoadError.value = null
    await loadRooms(false)
    // An unread list is not an empty one. The address keeps what was asked for until the retry.
    if (roomsLoadError.value) {
      if (!currentRoomId.value) messagesLoadError.value = roomsLoadError.value
      loadingMessages.value = false
      return
    }

    // Check for context from query params
    const roomFromQuery = route.query.room as string
    const workoutId = route.query.workoutId as string
    const isPlanned = route.query.isPlanned === 'true'
    const recommendationId = route.query.recommendationId as string
    const initialMessage = route.query.initialMessage as string

    if (roomFromQuery) {
      const roomExists = rooms.value.some((r) => r.roomId === roomFromQuery)
      if (roomExists) {
        await selectRoom(roomFromQuery)
      } else {
        useToast().add({
          title: t.value('toast_chat_not_found'),
          description: t.value('toast_chat_not_found_desc'),
          color: 'error'
        })
        await createNewChat()
        if (!currentRoomId.value) return
      }
      // Clear query params
      router.replace({ query: {} })
    } else if (workoutId || recommendationId || initialMessage || route.query.new) {
      // Create new chat
      const newRoomId = await createNewChat()
      if (!currentRoomId.value) return

      let text = initialMessage || ''
      if (workoutId) {
        text = isPlanned
          ? t.value('prefill_planned_workout', { id: workoutId })
          : t.value('prefill_completed_workout', { id: workoutId })
      } else if (recommendationId) {
        text = t.value('prefill_recommendation', { id: recommendationId })
      }

      if (text && newRoomId && newRoomId !== currentRoomId.value) {
        // Another chat was opened meanwhile, so the text waits in its own
        appendToDraft(newRoomId, text)
      } else if (text && newRoomId) {
        // Something may have been typed while the page was loading.
        input.value = [text, input.value.trim()].filter(Boolean).join('\n\n')
      }

      // Clear query params
      router.replace({ query: {} })
    } else {
      // No context provided - check if we should continue last chat or start new
      const roomWithUnsent = rooms.value.find(
        (room) => getQueuedOutgoingMessages(room.roomId).length > 0
      )
      if (roomWithUnsent) {
        await selectRoom(roomWithUnsent.roomId)
      } else if (rooms.value.length > 0 && rooms.value[0]) {
        const lastRoom = rooms.value[0]
        const lastActivity = lastRoom.index // Timestamp in ms
        const now = Date.now()
        const timeSinceLastActivity = now - lastActivity
        const FIFTEEN_MINUTES = 15 * 60 * 1000

        // If last message/room update was > 15 mins ago, start fresh
        if (timeSinceLastActivity > FIFTEEN_MINUTES) {
          await createNewChat()
        } else {
          await selectRoom(lastRoom.roomId)
        }
      } else {
        // Fallback if no rooms exist (API usually creates one, but just in case)
        await createNewChat()
      }
    }
  }

  async function selectRoom(roomId: string, options?: { skipLoad?: boolean }) {
    if (currentRoomId.value && currentRoomId.value !== roomId) {
      clearApprovalSyncTimer(currentRoomId.value)
    }
    if (roomId !== currentRoomId.value) {
      chat.messages = []
      messagesLoadError.value = null
      clearFailedRetryTimer()
    }
    currentRoomId.value = roomId
    awaitingTurnStart.value = false
    if (options?.skipLoad) {
      loadingMessages.value = false
      messagesLoadError.value = null
      setRoomStateSignature(roomId, serializeRoomState(buildRoomStateFromMessages([])))
      stopTurnPolling()
    } else {
      await loadMessages(roomId)
    }
    void processQueuedMessagesForRoom(roomId, { retryFailed: true })
    chatSidebarRef.value?.close()
    // Focus input after room selection
    nextTick(() => {
      chatInputRef.value?.focus()
    })
  }

  async function retryChatLoad() {
    if (!currentRoomId.value) return loadChat()
    if (roomsLoadError.value) await loadRooms(false)
    await loadMessages(currentRoomId.value)
  }

  let creatingChat: Promise<string | undefined> | null = null
  /** The chat that was open when the new one was asked for. */
  let roomBeforeNewChat = ''

  /** Opens a new chat and returns its ID. Two quick clicks ask for one chat. */
  function createNewChat() {
    creatingChat ??= startNewChat().finally(() => {
      creatingChat = null
    })
    return creatingChat
  }

  async function startNewChat(): Promise<string | undefined> {
    roomBeforeNewChat = currentRoomId.value
    try {
      const newRoom = await ($fetch as any)('/api/chat/rooms', {
        method: 'POST'
      })

      // A list refresh may have brought it already
      if (!rooms.value.some((room) => room.roomId === newRoom.roomId)) rooms.value.unshift(newRoom)

      // Track session start
      trackChatSessionStart(newRoom.roomId)

      // Another chat was opened meanwhile
      if (currentRoomId.value !== roomBeforeNewChat) return newRoom.roomId

      // Switch to new room without fetching messages (a freshly created room is empty)
      await selectRoom(newRoom.roomId, { skipLoad: true })
      return newRoom.roomId
    } catch (err: any) {
      console.error('Failed to create new chat:', err)
      if (!currentRoomId.value) {
        loadingMessages.value = false
        messagesLoadError.value = errorText(err) || t.value('toast_new_chat_failed_desc')
      }
      useToast().add({
        title: t.value('toast_new_chat_failed'),
        description: errorText(err) || t.value('toast_new_chat_failed_desc'),
        color: 'error'
      })
    }
  }

  async function deleteRoom(roomId: string) {
    try {
      await $fetch<any, string & {}>(`/api/chat/rooms/${roomId}`, {
        method: 'DELETE'
      })
      setQueuedOutgoingMessages(roomId, [])
      const index = rooms.value.findIndex((r) => r.roomId === roomId)
      const others = rooms.value.filter((r) => r.roomId !== roomId)
      // At once, so that another deletion does not open this one
      rooms.value = others

      // Another room may have been opened while the request ran
      if (currentRoomId.value === roomId) {
        // Select next room, or previous if the last one was deleted
        const nextRoom = others[Math.min(Math.max(index, 0), others.length - 1)]
        if (nextRoom) {
          // The athlete did not open it, so a chat that is being created still opens
          if (roomBeforeNewChat === roomId) roomBeforeNewChat = nextRoom.roomId
          await selectRoom(nextRoom.roomId)
          await loadRooms(false)
        } else {
          // No more rooms left, create a fresh one
          await createNewChat()
          await loadRooms(false)
        }
      } else {
        // Just refresh the list if we deleted a background room
        await loadRooms(false)
      }

      useToast().add({
        title: t.value('toast_room_deleted'),
        color: 'success'
      })
    } catch (err: any) {
      console.error('Failed to delete room:', err)
      useToast().add({
        title: t.value('common_error_title'),
        description: t.value('toast_room_delete_failed'),
        color: 'error'
      })
    }
  }

  async function renameRoom(roomId: string, newName: string) {
    try {
      await $fetch<any, string & {}>(`/api/chat/rooms/${roomId}`, {
        method: 'PATCH',
        body: { name: newName }
      })

      // Update locally or refresh
      await loadRooms(false)

      useToast().add({
        title: t.value('toast_room_renamed'),
        color: 'success'
      })
    } catch (err: any) {
      console.error('Failed to rename room:', err)
      useToast().add({
        title: t.value('common_error_title'),
        description: t.value('toast_room_rename_failed'),
        color: 'error'
      })
    }
  }

  // Get current room info
  const currentRoom = computed(() => rooms.value.find((r) => r.roomId === currentRoomId.value))

  const isCurrentRoomReadOnly = computed(() => currentRoom.value?.isReadOnly || false)

  const currentRoomName = computed(() => {
    return chatRoomName(currentRoom.value?.roomName, t.value) || t.value('chat_title')
  })

  // Share current chat room
  const isShareModalOpen = ref(false)
  const { toggle: toggleTriggerMonitor } = useTriggerMonitor()

  const chatMenuItems = computed(() => [
    [
      {
        label: t.value('memory_label'),
        icon: 'i-ph-bookmark-simple-bold',
        disabled: !currentRoomId.value,
        onSelect: () => {
          void openMemoryPanel()
        }
      },
      {
        label: t.value('nav_share'),
        icon: 'i-ph-share-network-bold',
        disabled: !currentRoomId.value,
        onSelect: () => {
          isShareModalOpen.value = true
        }
      },
      {
        label: t.value('nav_settings'),
        icon: 'i-ph-gear-six-bold',
        to: '/settings/ai'
      }
    ]
  ])

  /** Phones also keep what the desktop bar shows as buttons. */
  const chatOverflowItems = computed(() => [
    [
      {
        label: t.value('menu_tasks'),
        icon: 'i-ph-queue-bold',
        onSelect: () => toggleTriggerMonitor()
      },
      {
        label: t.value('menu_notifications'),
        icon: 'i-ph-bell-bold',
        to: '/notifications'
      },
      ...chatMenuItems.value[0]!
    ]
  ])

  const shareExpiryValue = ref('2592000')
  const isMemoryPanelOpen = ref(false)
  const loadingMemoryPanel = ref(false)
  const savingMemorySettings = ref(false)
  const showSensitiveMemories = ref(false)
  const memoryTab = ref<'global' | 'room'>('global')
  const memorySearch = ref('')
  const globalMemories = ref<any[]>([])
  const roomMemories = ref<any[]>([])
  const roomHistorySummary = ref('')
  const roomLastSummarizedAt = ref<string | null>(null)
  const editingMemory = ref<any | null>(null)
  const selectedMemoryId = ref<string | null>(null)
  const memoryDraft = ref({
    content: '',
    scope: 'GLOBAL',
    category: 'PREFERENCE',
    sensitive: false,
    pinned: false
  })
  const aiMemorySettings = ref({
    aiMemoryEnabled: false
  })

  const memoryCategories = computed(() => [
    { label: t.value('memory_category_preference'), value: 'PREFERENCE' },
    { label: t.value('memory_category_goal'), value: 'GOAL' },
    { label: t.value('memory_category_constraint'), value: 'CONSTRAINT' },
    { label: t.value('memory_category_profile'), value: 'PROFILE' },
    { label: t.value('memory_category_communication'), value: 'COMMUNICATION' },
    { label: t.value('memory_category_temporary'), value: 'TEMPORARY' }
  ])
  const memoryScopeItems = computed(() => [
    { label: t.value('memory_across_chats'), value: 'GLOBAL' },
    { label: t.value('memory_this_chat'), value: 'ROOM' }
  ])

  const { shareLink, generatingShareLink, generateShareLink } = useResourceShare(
    'CHAT_ROOM',
    computed(() => currentRoomId.value)
  )

  const visibleGlobalMemories = computed(() =>
    globalMemories.value.filter((memory) => showSensitiveMemories.value || !memory.sensitive)
  )
  const visibleRoomMemories = computed(() =>
    roomMemories.value.filter((memory) => showSensitiveMemories.value || !memory.sensitive)
  )
  const currentVisibleMemories = computed(() =>
    (memoryTab.value === 'global' ? visibleGlobalMemories.value : visibleRoomMemories.value).filter(
      (memory) =>
        !memorySearch.value.trim() ||
        [memory.content, memory.category, memory.source]
          .filter(Boolean)
          .some((value) =>
            String(value).toLowerCase().includes(memorySearch.value.trim().toLowerCase())
          )
    )
  )
  const isCurrentMemoryTabEmpty = computed(() => currentVisibleMemories.value.length === 0)
  const selectedMemory = computed(
    () =>
      currentVisibleMemories.value.find((memory) => memory.id === selectedMemoryId.value) || null
  )

  const copyToClipboard = () => {
    if (!shareLink.value) return

    navigator.clipboard.writeText(shareLink.value)
    toast.add({
      title: t.value('toast_copied'),
      description: t.value('toast_copied_desc'),
      color: 'success'
    })
  }

  const resetMemoryDraft = () => {
    memoryDraft.value = {
      content: '',
      scope: memoryTab.value === 'room' ? 'ROOM' : 'GLOBAL',
      category: 'PREFERENCE',
      sensitive: false,
      pinned: false
    }
  }

  const selectMemoryTab = (tab: 'global' | 'room') => {
    memoryTab.value = tab
    memorySearch.value = ''
    editingMemory.value = null
    selectedMemoryId.value = null
    memoryDraft.value.scope = tab === 'room' ? 'ROOM' : 'GLOBAL'
  }

  const formatDateTime = (value?: string | Date | null) => {
    if (!value) return ''
    return formatLocalizedDate(value, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    })
  }

  const toggleMemoryEnabled = (value: boolean) => {
    void saveMemoryEnabledSetting(value)
  }

  const getOppositeMemoryScope = (scope: 'GLOBAL' | 'ROOM') =>
    scope === 'GLOBAL' ? 'ROOM' : 'GLOBAL'

  const formatMemoryCategory = (category?: string | null) => {
    switch (category) {
      case 'PREFERENCE':
        return t.value('memory_category_preference')
      case 'GOAL':
        return t.value('memory_category_goal')
      case 'CONSTRAINT':
        return t.value('memory_category_constraint')
      case 'PROFILE':
        return t.value('memory_category_profile')
      case 'COMMUNICATION':
        return t.value('memory_category_communication')
      case 'TEMPORARY':
        return t.value('memory_category_temporary')
      default:
        return category || t.value('memory_label')
    }
  }

  const formatMemorySource = (source?: string | null) => {
    switch (source) {
      case 'MANUAL_UI':
        return t.value('memory_source_manual')
      case 'USER_EXPLICIT':
        return t.value('memory_source_chat')
      case 'AUTO':
        return t.value('memory_source_auto')
      default:
        return source || t.value('memory_source_unknown')
    }
  }

  const formatMemoryScope = (scope?: string | null) => {
    return scope === 'ROOM' ? t.value('memory_this_chat') : t.value('memory_across_chats')
  }

  const memoryRequest = createLatestRequest(() => currentRoomId.value)

  const loadMemoryState = async () => {
    const roomId = currentRoomId.value
    if (!roomId) return

    const isCurrent = memoryRequest.begin()
    loadingMemoryPanel.value = true

    try {
      const [memoryResponse, roomMemoryResponse, settingsResponse] = await Promise.all([
        ($fetch as any)('/api/chat/memory'),
        ($fetch as any)(`/api/chat/rooms/${roomId}/memory`),
        ($fetch as any)('/api/settings/ai')
      ])
      if (!isCurrent()) return

      globalMemories.value = memoryResponse?.grouped?.global || []
      roomMemories.value = roomMemoryResponse?.memories || []
      roomHistorySummary.value = roomMemoryResponse?.historySummary || ''
      roomLastSummarizedAt.value = roomMemoryResponse?.lastSummarizedAt || null
      aiMemorySettings.value.aiMemoryEnabled = settingsResponse?.aiMemoryEnabled === true
      if (!selectedMemoryId.value) {
        selectedMemoryId.value = currentVisibleMemories.value[0]?.id || null
      }
      if (!memoryDraft.value.content) {
        resetMemoryDraft()
      }
    } catch (error) {
      if (!isCurrent()) return
      console.error('[Chat] Failed to load memory state:', error)
      toast.add({
        title: t.value('memory_unavailable'),
        description: t.value('memory_unavailable_desc'),
        color: 'error'
      })
    } finally {
      if (isCurrent()) loadingMemoryPanel.value = false
    }
  }

  const openMemoryPanel = async () => {
    const wasOpen = isMemoryPanelOpen.value
    isMemoryPanelOpen.value = true
    resetMemoryDraft()
    if (wasOpen) {
      await loadMemoryState()
    }
  }

  const saveMemoryEnabledSetting = async (value: boolean) => {
    savingMemorySettings.value = true
    try {
      await $fetch<any, string & {}>('/api/settings/ai', {
        method: 'POST',
        body: {
          aiMemoryEnabled: value
        }
      })
      aiMemorySettings.value.aiMemoryEnabled = value
      toast.add({
        title: value ? t.value('memory_enabled') : t.value('memory_disabled'),
        color: 'success'
      })
    } catch (error: any) {
      aiMemorySettings.value.aiMemoryEnabled = !value
      toast.add({
        title: t.value('memory_setting_failed'),
        description: serverError(error) || t.value('memory_setting_failed_desc'),
        color: 'error'
      })
    } finally {
      savingMemorySettings.value = false
    }
  }

  // The forms are closed for input while saving: what is typed then would be lost.
  const savingMemory = ref(false)

  const createMemory = async () => {
    const content = memoryDraft.value.content.trim()
    if (!content || savingMemory.value) return
    savingMemory.value = true

    try {
      await $fetch<any, string & {}>('/api/chat/memory', {
        method: 'POST',
        body: {
          content,
          scope: memoryDraft.value.scope,
          roomId: memoryDraft.value.scope === 'ROOM' ? currentRoomId.value : null,
          category: memoryDraft.value.category,
          sensitive: memoryDraft.value.sensitive,
          pinned: memoryDraft.value.pinned
        }
      })

      resetMemoryDraft()
      await loadMemoryState()
      selectedMemoryId.value = null
      toast.add({
        title: t.value('memory_saved'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('memory_save_failed_title'),
        description: serverError(error) || t.value('memory_save_failed_desc'),
        color: 'error'
      })
    } finally {
      savingMemory.value = false
    }
  }

  const startEditingMemory = (memory: any) => {
    selectedMemoryId.value = memory.id
    editingMemory.value = {
      ...memory
    }
  }

  const cancelEditingMemory = () => {
    editingMemory.value = null
  }

  const saveEditedMemory = async () => {
    if (!editingMemory.value?.id || savingMemory.value) return
    const editingMemoryId = editingMemory.value.id
    savingMemory.value = true

    try {
      await $fetch<any, string & {}>(`/api/chat/memory/${editingMemory.value.id}`, {
        method: 'PATCH',
        body: {
          content: editingMemory.value.content,
          category: editingMemory.value.category,
          scope: editingMemory.value.scope,
          roomId:
            editingMemory.value.scope === 'ROOM'
              ? editingMemory.value.roomId || currentRoomId.value
              : null,
          pinned: editingMemory.value.pinned,
          sensitive: editingMemory.value.sensitive
        }
      })
      // The user may have moved on to another memory or chat while this was saving.
      const stillEditing = editingMemory.value?.id === editingMemoryId
      if (stillEditing) cancelEditingMemory()
      await loadMemoryState()
      if (stillEditing) selectedMemoryId.value = editingMemoryId
      toast.add({
        title: t.value('toast_memory_updated'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('memory_update_failed'),
        description: serverError(error) || t.value('memory_update_failed_desc'),
        color: 'error'
      })
    } finally {
      savingMemory.value = false
    }
  }

  const deleteMemory = async (memoryId: string) => {
    try {
      await $fetch<any, string & {}>(`/api/chat/memory/${memoryId}`, {
        method: 'DELETE'
      })
      await loadMemoryState()
      if (selectedMemoryId.value === memoryId) {
        selectedMemoryId.value = currentVisibleMemories.value[0]?.id || null
      }
      toast.add({
        title: t.value('memory_deleted'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('memory_delete_failed'),
        description: serverError(error) || t.value('memory_delete_failed_desc'),
        color: 'error'
      })
    }
  }

  const toggleMemoryPinned = async (memory: any) => {
    try {
      await $fetch<any, string & {}>(`/api/chat/memory/${memory.id}`, {
        method: 'PATCH',
        body: {
          pinned: !memory.pinned
        }
      })
      await loadMemoryState()
    } catch (error: any) {
      toast.add({
        title: t.value('memory_pin_failed'),
        description: serverError(error) || t.value('memory_pin_failed_desc'),
        color: 'error'
      })
    }
  }

  const moveMemoryScope = async (memory: any, scope: 'GLOBAL' | 'ROOM') => {
    try {
      await $fetch<any, string & {}>(`/api/chat/memory/${memory.id}`, {
        method: 'PATCH',
        body: {
          scope,
          roomId: scope === 'ROOM' ? currentRoomId.value : null
        }
      })
      await loadMemoryState()
    } catch (error: any) {
      toast.add({
        title: t.value('memory_move_failed'),
        description: serverError(error) || t.value('memory_move_failed_desc'),
        color: 'error'
      })
    }
  }

  const rememberFromText = async (text: string, scope: 'GLOBAL' | 'ROOM' = 'GLOBAL') => {
    const content = text.trim()
    if (!content) return

    try {
      await $fetch<any, string & {}>('/api/chat/memory/remember', {
        method: 'POST',
        body: {
          content,
          scope,
          roomId: scope === 'ROOM' ? currentRoomId.value : null,
          createdFrom: 'chat_action'
        }
      })
      if (isMemoryPanelOpen.value) {
        await loadMemoryState()
      }
      toast.add({
        title: scope === 'ROOM' ? t.value('memory_saved_room') : t.value('memory_saved_global'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('memory_save_failed'),
        description: serverError(error) || t.value('memory_save_failed_desc'),
        color: 'error'
      })
    }
  }

  const forgetFromText = async (text: string) => {
    const content = text.trim()
    if (!content) return

    try {
      const response = await ($fetch as any)('/api/chat/memory/forget', {
        method: 'POST',
        body: {
          content,
          roomId: currentRoomId.value
        }
      })
      if (isMemoryPanelOpen.value) {
        await loadMemoryState()
      }
      if (response?.status === 'ambiguous') {
        toast.add({
          title: t.value('memory_multiple_matched'),
          description: t.value('memory_multiple_matched_desc'),
          color: 'warning'
        })
        return
      }
      if (response?.status === 'not_found') {
        toast.add({
          title: t.value('memory_none_matched'),
          color: 'neutral'
        })
        return
      }
      toast.add({
        title: t.value('memory_removed'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('memory_forget_failed'),
        description: serverError(error) || t.value('memory_forget_failed_desc'),
        color: 'error'
      })
    }
  }

  const onRememberMessage = async (payload: { text: string }) => {
    await rememberFromText(payload.text, 'GLOBAL')
  }

  const onForgetMessage = async (payload: { text: string }) => {
    await forgetFromText(payload.text)
  }

  const selectMemory = (memory: any) => {
    selectedMemoryId.value = memory.id
    editingMemory.value = null
  }

  const beginCreateMemory = () => {
    editingMemory.value = null
    selectedMemoryId.value = null
    resetMemoryDraft()
  }

  const clearOutgoingQueueState = () => {
    clearChatOutgoingQueue()
    Object.keys(queueReconcileTimersByRoom).forEach((roomId) => clearQueueReconcileTimer(roomId))
  }

  watch(isShareModalOpen, () => {
    if (!isShareModalOpen.value) {
      shareLink.value = ''
    }
  })

  watch(currentRoomId, () => {
    shareLink.value = ''
  })

  watch(isMemoryPanelOpen, (open) => {
    if (open && currentRoomId.value) {
      void loadMemoryState()
    }
  })

  watch(currentRoomId, () => {
    roomMemories.value = []
    roomHistorySummary.value = ''
    roomLastSummarizedAt.value = null
    loadingMemoryPanel.value = false
    if (editingMemory.value?.roomId) editingMemory.value = null
    selectedMemoryId.value = editingMemory.value?.id || null

    if (isMemoryPanelOpen.value && currentRoomId.value) {
      void loadMemoryState()
    }
  })

  watch(
    () => [userStore.user?.id, coachingStore.actingAsUserId] as const,
    ([nextUserId, nextActingAsUserId], previous) => {
      const [prevUserId, prevActingAsUserId] = previous || [undefined, undefined]
      if (
        (prevUserId && nextUserId && prevUserId !== nextUserId) ||
        prevActingAsUserId !== nextActingAsUserId
      ) {
        clearOutgoingQueueState()
        clearDrafts()
        chatInputRef.value?.clearAttachments()
      }
    }
  )

  watch(
    () => [uiChatStatus.value, queuedMessageCount.value] as const,
    ([status, queueCount]) => {
      if (!currentRoomId.value || status !== 'ready' || queueCount === 0) return
      // The history can already hold the message, and is followed by the queue anyway.
      if (loadingMessages.value) return
      void processQueuedMessagesForRoom(currentRoomId.value)
    },
    { flush: 'post' }
  )

  /** The turn whose resume or retry request is still running. */
  const restartingTurnId = ref<string | null>(null)

  async function resumeTurn(turnId: string) {
    if (!turnId || restartingTurnId.value) return
    restartingTurnId.value = turnId

    try {
      await $fetch<any, string & {}>(`/api/chat/turns/${turnId}/resume`, {
        method: 'POST'
      })
      // The answer starts again, so the finished copy must not win over the new one.
      chat.messages = applyChatTurnStatus(
        (chat.messages as any[]).filter(
          (message) => message.role !== 'assistant' || message.metadata?.turnId !== turnId
        ),
        turnId,
        'QUEUED'
      ) as any
      if (currentRoomId.value) {
        await loadMessages(currentRoomId.value)
      }
      restartTurnPolling({ forceForMs: 15000 })
      toast.add({
        title: t.value('toast_response_resumed'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('toast_resume_failed'),
        description: serverError(error) || t.value('toast_resume_failed_desc'),
        color: 'error'
      })
    } finally {
      restartingTurnId.value = null
    }
  }

  async function retryTurn(turnId: string) {
    if (!turnId || restartingTurnId.value) return
    restartingTurnId.value = turnId

    try {
      await $fetch<any, string & {}>(`/api/chat/turns/${turnId}/retry`, {
        method: 'POST'
      })
      if (currentRoomId.value) {
        await loadMessages(currentRoomId.value)
      }
      restartTurnPolling({ forceForMs: 15000 })
      toast.add({
        title: t.value('toast_retry_queued'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('toast_retry_failed'),
        description: serverError(error) || t.value('toast_retry_failed_desc'),
        color: 'error'
      })
    } finally {
      restartingTurnId.value = null
    }
  }
</script>

<template>
  <UDashboardPanel
    id="chat"
    class="overflow-hidden"
    :style="{
      height: keyboardOpen
        ? chatViewportHeight
        : `calc(${chatViewportHeight} - var(--view-as-bar, 0px))`
    }"
    :ui="{ body: 'p-0 min-h-0 overflow-hidden' }"
  >
    <template #header>
      <div class="sticky top-0 z-20">
        <UDashboardNavbar :title="t('chat_title')">
          <template #leading>
            <UDashboardSidebarCollapse />
            <UButton
              color="neutral"
              variant="ghost"
              icon="i-ph-clock-bold"
              :aria-label="t('memory_open_history')"
              @click="
                () => {
                  void chatSidebarRef?.open()
                }
              "
            />
          </template>
          <template #right>
            <LayoutPageNavbarActions :overflow-items="chatOverflowItems">
              <ClientOnly>
                <DashboardTriggerMonitorButton />
                <NotificationDropdown />
              </ClientOnly>
              <UDropdownMenu :items="chatMenuItems" :content="{ align: 'end' }">
                <UButton
                  color="neutral"
                  variant="ghost"
                  icon="i-ph-dots-three-bold"
                  size="sm"
                  :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
                />
              </UDropdownMenu>
              <UButton
                color="primary"
                variant="solid"
                icon="i-ph-chat-circle-dots-bold"
                :aria-label="t('nav_new_chat')"
                size="sm"
                @click="
                  () => {
                    void createNewChat()
                  }
                "
              >
                <span class="hidden md:inline">{{ t('nav_new_chat') }}</span>
                <span class="md:hidden">{{ t('controls_chat') }}</span>
              </UButton>

              <template #mobile>
                <LayoutNavbarIconButton
                  icon="i-ph-chat-circle-dots-bold"
                  :label="t('nav_new_chat')"
                  color="primary"
                  variant="solid"
                  @click="
                    () => {
                      void createNewChat()
                    }
                  "
                />
              </template>
            </LayoutPageNavbarActions>
          </template>
        </UDashboardNavbar>
      </div>
    </template>

    <template #body>
      <div class="flex h-full min-h-0 overscroll-none">
        <!-- Sidebar and Mobile Drawer -->
        <ChatSidebar
          ref="chatSidebarRef"
          :rooms="rooms"
          :current-room-id="currentRoomId"
          :loading="loadingRooms"
          @select="selectRoom"
          @delete="deleteRoom"
          @rename="renameRoom"
        />

        <!-- Chat Area -->
        <div class="flex-1 flex min-w-0 min-h-0 flex-col overflow-hidden">
          <!-- Read-only Banner -->
          <div v-if="isCurrentRoomReadOnly" class="p-2 sm:p-4 border-b bg-warning/5">
            <UAlert
              color="warning"
              variant="subtle"
              icon="i-ph-info-bold"
              :title="t('legacy_banner_title')"
              :description="t('legacy_banner_desc')"
            >
              <template #actions>
                <UButton
                  color="neutral"
                  variant="outline"
                  size="xs"
                  :label="t('legacy_banner_action')"
                  @click="
                    () => {
                      void createNewChat()
                    }
                  "
                />
              </template>
            </UAlert>
          </div>

          <!-- Messages -->
          <ChatMessageList
            :key="currentRoomId || 'no-room'"
            :messages="chatMessages"
            :status="uiChatStatus"
            :loading="loadingMessages"
            :load-error="messagesLoadError"
            :can-edit-messages="
              uiChatStatus === 'ready' && queuedMessageCount === 0 && !isCurrentRoomReadOnly
            "
            :editing-message-id="editingMessage?.id || null"
            :editing-content="editingContent"
            :saving-edited-message="savingEditedMessage"
            :restarting-turn-id="restartingTurnId"
            @tool-approval="onToolApproval"
            @edit-message="openEditMessageInline"
            @update:editing-content="editingContent = $event"
            @save-edit="saveEditedMessage"
            @cancel-edit="cancelEditedMessage"
            @resume-turn="resumeTurn"
            @retry-turn="retryTurn"
            @remember-message="onRememberMessage"
            @forget-message="onForgetMessage"
            @retry-load="retryChatLoad"
            @image-error="onImageError"
          />

          <!-- Input -->
          <ChatInput
            ref="chatInputRef"
            v-model="input"
            :room-id="currentRoomId"
            :error="chat.error"
            :disabled="isCurrentRoomReadOnly"
            :queued-count="queuedMessageCount"
            :has-active-turn="uiChatStatus === 'streaming'"
            mobile-enter-behavior="newline"
            @dictated="appendToDraft"
            @submit="onSubmit"
          />
        </div>
      </div>
    </template>
  </UDashboardPanel>

  <USlideover
    v-model:open="isMemoryPanelOpen"
    :title="t('memory_manage')"
    :description="t('memory_manage_desc')"
    side="right"
    :ui="{
      content: 'w-full sm:max-w-6xl',
      body: 'flex min-h-0 flex-col overflow-hidden p-0 sm:p-0'
    }"
  >
    <template #body>
      <div class="flex min-h-0 flex-1 flex-col">
        <div class="border-b border-default px-4 py-4">
          <div class="flex flex-wrap items-center gap-2">
            <UTabs
              :model-value="memoryTab"
              :content="false"
              size="sm"
              :items="[
                { label: t('memory_across_chats'), value: 'global' },
                { label: t('memory_this_chat'), value: 'room' }
              ]"
              @update:model-value="selectMemoryTab($event as 'global' | 'room')"
            />
            <div class="ml-auto flex flex-wrap items-center gap-3">
              <USwitch
                :model-value="showSensitiveMemories"
                :label="t('memory_show_sensitive')"
                @update:model-value="showSensitiveMemories = !!$event"
              />
              <USwitch
                :model-value="aiMemorySettings.aiMemoryEnabled"
                :disabled="savingMemorySettings"
                :label="t('memory_use')"
                @update:model-value="toggleMemoryEnabled(!!$event)"
              />
            </div>
          </div>
          <div class="mt-4 flex flex-wrap items-center gap-3">
            <UInput
              v-model="memorySearch"
              :aria-label="t('memory_search')"
              icon="i-ph-magnifying-glass-bold"
              :placeholder="t('memory_search')"
              class="min-w-0 flex-1 max-sm:basis-full [&_input]:text-base"
            />
            <UButton
              color="neutral"
              variant="outline"
              icon="i-ph-plus-bold"
              @click="
                () => {
                  void beginCreateMemory()
                }
              "
            >
              {{ t('memory_add') }}
            </UButton>
            <UButton
              color="neutral"
              variant="ghost"
              @click="
                () => {
                  void loadMemoryState()
                }
              "
            >
              {{ t('memory_refresh') }}
            </UButton>
          </div>
        </div>

        <div class="flex min-h-0 flex-1 flex-col lg:flex-row">
          <div
            class="flex min-h-0 w-full flex-col border-b border-default lg:w-[24rem] lg:border-b-0 lg:border-r"
          >
            <div v-if="loadingMemoryPanel" class="space-y-3">
              <div class="p-4">
                <USkeleton class="h-24 w-full rounded-xl" />
              </div>
              <div class="px-4 pb-4">
                <USkeleton class="h-24 w-full rounded-xl" />
              </div>
            </div>

            <div v-else class="min-h-0 flex-1 overflow-y-auto p-4">
              <div
                v-if="memoryTab === 'room' && roomHistorySummary"
                class="mb-4 rounded-xl border border-default bg-muted p-4"
              >
                <div class="mb-2 flex items-center justify-between gap-3">
                  <div class="text-sm font-semibold">{{ t('memory_room_summary') }}</div>
                  <div v-if="roomLastSummarizedAt" class="text-xs text-muted">
                    {{ formatDateTime(roomLastSummarizedAt) }}
                  </div>
                </div>
                <p class="text-sm leading-6 text-default">
                  {{ roomHistorySummary }}
                </p>
              </div>

              <div
                v-if="isCurrentMemoryTabEmpty"
                class="rounded-xl border border-dashed border-accented p-6 text-sm text-muted"
              >
                {{ t('memory_empty') }}
              </div>

              <div class="space-y-3">
                <div
                  v-for="memory in currentVisibleMemories"
                  :key="memory.id"
                  v-press
                  :aria-pressed="selectedMemoryId === memory.id"
                  class="cursor-pointer rounded-xl border p-4 transition-colors"
                  :class="
                    selectedMemoryId === memory.id
                      ? 'border-primary bg-primary/5'
                      : 'border-default bg-default'
                  "
                  @click="
                    () => {
                      void selectMemory(memory)
                    }
                  "
                >
                  <div class="mb-3 flex flex-wrap items-center gap-2">
                    <UBadge color="neutral" variant="soft" size="xs">
                      {{ formatMemoryCategory(memory.category) }}
                    </UBadge>
                    <UBadge color="neutral" variant="outline" size="xs">
                      {{ formatMemorySource(memory.source) }}
                    </UBadge>
                    <UBadge v-if="memory.scope === 'ROOM'" color="warning" variant="soft" size="xs">
                      {{ formatMemoryScope(memory.scope) }}
                    </UBadge>
                    <UBadge v-else color="primary" variant="soft" size="xs">
                      {{ formatMemoryScope(memory.scope) }}
                    </UBadge>
                    <UBadge v-if="memory.sensitive" color="error" variant="soft" size="xs">
                      {{ t('memory_sensitive') }}
                    </UBadge>
                    <UBadge v-if="memory.pinned" color="success" variant="soft" size="xs">
                      {{ t('memory_pinned') }}
                    </UBadge>
                  </div>
                  <p class="line-clamp-3 text-sm leading-6 text-highlighted">
                    {{ memory.content }}
                  </p>
                  <div class="mt-3 text-xs text-muted">
                    {{ t('memory_updated_at', { time: formatDateTime(memory.updatedAt) }) }}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div class="min-h-0 flex-1 overflow-y-auto">
            <div class="p-4 sm:p-6">
              <div>
                <template v-if="editingMemory">
                  <div class="mb-4 flex items-center justify-between gap-3">
                    <div>
                      <h3 class="text-base font-semibold text-highlighted">
                        {{ t('memory_edit') }}
                      </h3>
                      <p class="mt-1 max-w-2xl text-sm text-toned">
                        {{ t('memory_edit_desc') }}
                      </p>
                    </div>
                  </div>
                  <div class="space-y-4">
                    <UTextarea
                      v-model="editingMemory.content"
                      :disabled="savingMemory"
                      :aria-label="$t({ key: 'memory_content', ns: 'a11y' })"
                      :rows="4"
                      autoresize
                      class="w-full [&_textarea]:text-sm [&_textarea]:leading-6"
                    />
                    <div class="grid gap-3 sm:grid-cols-2">
                      <USelect
                        v-model="editingMemory.category"
                        :disabled="savingMemory"
                        :aria-label="$t({ key: 'category', ns: 'a11y' })"
                        :items="memoryCategories"
                        class="w-full"
                      />
                      <USelect
                        v-model="editingMemory.scope"
                        :disabled="savingMemory"
                        :aria-label="$t({ key: 'scope', ns: 'a11y' })"
                        :items="memoryScopeItems"
                        class="w-full"
                      />
                    </div>
                    <div class="flex flex-wrap items-center gap-3">
                      <USwitch
                        v-model="editingMemory.sensitive"
                        :disabled="savingMemory"
                        :label="t('memory_sensitive')"
                        :description="t('memory_sensitive_help')"
                      />
                      <USwitch
                        v-model="editingMemory.pinned"
                        :disabled="savingMemory"
                        :label="t('memory_pin_label')"
                        :description="t('memory_pin_help')"
                      />
                    </div>
                  </div>
                </template>

                <template v-else-if="selectedMemory">
                  <div class="mb-4">
                    <div class="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h3 class="text-base font-semibold text-highlighted">
                          {{ t('memory_details') }}
                        </h3>
                        <div class="mt-2 flex flex-wrap items-center gap-2">
                          <UBadge color="neutral" variant="soft" size="xs">
                            {{ formatMemoryCategory(selectedMemory.category) }}
                          </UBadge>
                          <UBadge color="neutral" variant="outline" size="xs">
                            {{ formatMemorySource(selectedMemory.source) }}
                          </UBadge>
                          <UBadge
                            :color="selectedMemory.scope === 'ROOM' ? 'warning' : 'primary'"
                            variant="soft"
                            size="xs"
                          >
                            {{ formatMemoryScope(selectedMemory.scope) }}
                          </UBadge>
                          <UBadge
                            v-if="selectedMemory.sensitive"
                            color="error"
                            variant="soft"
                            size="xs"
                          >
                            {{ t('memory_sensitive') }}
                          </UBadge>
                          <UBadge
                            v-if="selectedMemory.pinned"
                            color="success"
                            variant="soft"
                            size="xs"
                          >
                            {{ t('memory_pinned') }}
                          </UBadge>
                        </div>
                      </div>
                      <div class="flex items-center gap-1">
                        <UButton
                          :aria-label="
                            selectedMemory.pinned
                              ? $t({ key: 'a11y_unpin', ns: 'common' })
                              : $t({ key: 'a11y_pin', ns: 'common' })
                          "
                          size="sm"
                          color="neutral"
                          variant="ghost"
                          :icon="selectedMemory.pinned ? 'i-ph-star-fill' : 'i-ph-star-bold'"
                          @click="
                            () => {
                              void toggleMemoryPinned(selectedMemory)
                            }
                          "
                        />
                        <UButton
                          :aria-label="$t({ key: 'a11y_open', ns: 'common' })"
                          size="sm"
                          color="neutral"
                          variant="ghost"
                          icon="i-ph-arrow-circle-right-bold"
                          @click="
                            () => {
                              moveMemoryScope(
                                selectedMemory,
                                getOppositeMemoryScope(selectedMemory.scope)
                              )
                            }
                          "
                        />
                        <UButton
                          :aria-label="$t({ key: 'a11y_edit', ns: 'common' })"
                          size="sm"
                          color="neutral"
                          variant="ghost"
                          icon="i-ph-note-pencil-bold"
                          @click="
                            () => {
                              void startEditingMemory(selectedMemory)
                            }
                          "
                        />
                        <UButton
                          :aria-label="$t({ key: 'a11y_delete', ns: 'common' })"
                          size="sm"
                          color="error"
                          variant="ghost"
                          icon="i-ph-trash-bold"
                          @click="
                            () => {
                              void deleteMemory(selectedMemory.id)
                            }
                          "
                        />
                      </div>
                    </div>
                  </div>
                  <p class="max-w-4xl text-sm leading-7 text-highlighted">
                    {{ selectedMemory.content }}
                  </p>
                  <div
                    class="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-default pt-4 text-xs text-muted"
                  >
                    <div class="flex items-center gap-2">
                      <span class="font-medium text-muted">
                        {{ t('memory_updated_label') }}
                      </span>
                      <span>{{ formatDateTime(selectedMemory.updatedAt) }}</span>
                    </div>
                    <div class="flex items-center gap-2">
                      <span class="font-medium text-muted">
                        {{ t('memory_confirmed') }}
                      </span>
                      <span>{{
                        formatDateTime(selectedMemory.lastConfirmedAt) || t('memory_not_confirmed')
                      }}</span>
                    </div>
                  </div>
                </template>

                <template v-else>
                  <div class="mb-4">
                    <h3 class="text-base font-semibold text-highlighted">
                      {{ t('memory_add_title') }}
                    </h3>
                    <p class="mt-1 max-w-2xl text-sm text-toned">
                      {{ t('memory_add_desc') }}
                    </p>
                  </div>
                  <div class="space-y-4">
                    <UTextarea
                      v-model="memoryDraft.content"
                      :disabled="savingMemory"
                      :aria-label="$t({ key: 'memory_content', ns: 'a11y' })"
                      :rows="5"
                      autoresize
                      class="w-full [&_textarea]:text-sm [&_textarea]:leading-6"
                      :placeholder="t('memory_example')"
                    />
                    <div class="grid gap-3 sm:grid-cols-2">
                      <USelect
                        v-model="memoryDraft.scope"
                        :disabled="savingMemory"
                        :aria-label="$t({ key: 'scope', ns: 'a11y' })"
                        :items="memoryScopeItems"
                        class="w-full"
                      />
                      <USelect
                        v-model="memoryDraft.category"
                        :disabled="savingMemory"
                        :aria-label="$t({ key: 'category', ns: 'a11y' })"
                        :items="memoryCategories"
                        class="w-full"
                      />
                    </div>
                    <div class="flex flex-wrap items-center gap-3">
                      <USwitch
                        v-model="memoryDraft.sensitive"
                        :disabled="savingMemory"
                        :label="t('memory_sensitive')"
                        :description="t('memory_sensitive_help')"
                      />
                      <USwitch
                        v-model="memoryDraft.pinned"
                        :disabled="savingMemory"
                        :label="t('memory_pin_label')"
                        :description="t('memory_pin_help')"
                      />
                    </div>
                  </div>
                </template>
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>
    <template v-if="editingMemory || !selectedMemory" #footer>
      <template v-if="editingMemory">
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              void cancelEditingMemory()
            }
          "
          >{{ t('action_cancel') }}</UButton
        >
        <UButton
          :loading="savingMemory"
          @click="
            () => {
              void saveEditedMemory()
            }
          "
          >{{ t('memory_save_changes') }}</UButton
        >
      </template>
      <UButton
        v-else
        :loading="savingMemory"
        @click="
          () => {
            void createMemory()
          }
        "
        >{{ t('memory_save') }}</UButton
      >
    </template>
  </USlideover>

  <UModal
    v-model:open="isShareModalOpen"
    :title="t('modal_share_title', { name: currentRoomName })"
    :description="t('modal_share_history_desc')"
  >
    <template #body>
      <ShareAccessPanel
        :link="shareLink"
        :loading="generatingShareLink"
        :expiry-value="shareExpiryValue"
        :resource-label="t('page_share_history_label')"
        :share-title="t('page_share_link_title', { name: currentRoomName })"
        @update:expiry-value="shareExpiryValue = $event"
        @generate="generateShareLink"
        @copy="copyToClipboard"
      />
    </template>
  </UModal>
</template>
