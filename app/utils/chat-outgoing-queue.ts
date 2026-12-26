import { ref } from 'vue'

export const CHAT_OUTGOING_QUEUE_STORAGE_KEY = 'coach-chat-outgoing-queue'

/** Counts the clearings, so that an open chat page drops its copy instead of storing it again. */
export const chatOutgoingClearings = ref(0)

export function clearChatOutgoingQueue() {
  if (!import.meta.client) return
  chatOutgoingClearings.value++
  try {
    sessionStorage.removeItem(CHAT_OUTGOING_QUEUE_STORAGE_KEY)
  } catch (error) {
    console.warn('[Chat] Could not clear the unsent messages:', error)
  }
}

type StoredChatOutgoing = {
  id: string
  /** Whose message it is. It must never go out under another account of the same browser. */
  accountId: string
  createdAt: Date
  sending?: boolean
}
type ChatOutgoingByRoom<T> = Record<string, T[]>

function readStoredQueue(): ChatOutgoingByRoom<any> {
  try {
    return JSON.parse(sessionStorage.getItem(CHAT_OUTGOING_QUEUE_STORAGE_KEY) || '{}') || {}
  } catch {
    return {}
  }
}

function writeStoredQueue(queue: ChatOutgoingByRoom<any>) {
  try {
    sessionStorage.setItem(CHAT_OUTGOING_QUEUE_STORAGE_KEY, JSON.stringify(queue))
  } catch (error) {
    // Full or blocked storage must not stop the message itself.
    console.warn('[Chat] Could not keep the unsent messages:', error)
  }
}

export function loadChatOutgoingQueue<T extends StoredChatOutgoing>(
  accountId: string
): ChatOutgoingByRoom<T> {
  if (!import.meta.client || !accountId) return {}
  return Object.fromEntries(
    Object.entries(readStoredQueue()).map(([roomId, messages]) => [
      roomId,
      messages
        .filter((message) => !message.accountId || message.accountId === accountId)
        // The page that was sending it is gone.
        .map(({ sending: _sending, ...message }) => ({
          ...message,
          accountId,
          // An earlier version of the app stored no account. Such a message counts as old, so it
          // goes back to the message field of its room and is not sent by itself.
          createdAt: new Date(message.accountId ? message.createdAt : 0)
        }))
    ])
  )
}

export function storeChatOutgoingQueue<T extends StoredChatOutgoing>(queue: ChatOutgoingByRoom<T>) {
  if (import.meta.client) writeStoredQueue(queue)
}

/** For a message that arrived after its page was left, when nothing else updates the storage. */
export function removeStoredChatOutgoing(id: string) {
  if (!import.meta.client) return
  writeStoredQueue(
    Object.fromEntries(
      Object.entries(readStoredQueue()).map(([roomId, messages]) => [
        roomId,
        messages.filter((message) => message.id !== id)
      ])
    )
  )
}

const MAX_UNATTENDED_AGE_MS = 60 * 60 * 1000

/** Too old to go out by itself: the athlete may not remember it, or want it any more. */
export const isStaleChatOutgoing = (message: { createdAt: Date }) =>
  Date.now() - message.createdAt.getTime() > MAX_UNATTENDED_AGE_MS

const MAX_AUTOMATIC_RETRIES = 3

/** A refused message fails the same way every time, unlike one that never reached the server. */
export function isRefusedChatSend(error: any) {
  const status = Number(error?.statusCode ?? error?.status)
  return status >= 400 && status < 500 && ![401, 408].includes(status)
}

export const isChatQuotaError = (error: any) =>
  Number(error?.statusCode ?? error?.status) === 429 ||
  /quota exceeded/i.test(String(error?.message || ''))

/** Wait before the next automatic attempt, or null when the athlete has to start it. */
export function getChatRetryDelay(message: { attempts?: number }) {
  const attempts = message.attempts || 0
  return attempts <= MAX_AUTOMATIC_RETRIES ? 5000 * 2 ** Math.max(0, attempts - 1) : null
}

// The SDK reports transport failures through onError, but resolves sendMessage.
// Serialize invocations across rooms: SDK callbacks carry no request identity.
// A previous chat.error is not an outcome for the next invocation.
export function createChatSendAttemptTracker() {
  let tail: Promise<void> | undefined
  let active: { roomId: string; error?: Error } | undefined
  return {
    get roomId() {
      return active?.roomId
    },
    onError(error: Error) {
      if (active) active.error = error
    },
    async send(roomId: string, send: () => Promise<unknown>) {
      const previous = tail
      let release!: () => void
      tail = new Promise<void>((resolve) => {
        release = resolve
      })
      if (previous) await previous
      const attempt = { roomId } as { roomId: string; error?: Error }
      active = attempt
      try {
        await send()
        // This parser error is already recovered by reloading persisted history.
        if (attempt.error && !attempt.error.message.includes('No tool invocation found')) {
          throw attempt.error
        }
      } finally {
        if (active === attempt) active = undefined
        release()
      }
    }
  }
}

// Both direct and queued sends must use the same completion contract.
export async function dispatchChatOutgoing<
  T extends { id: string; roomId: string; failed?: boolean; attempts?: number }
>(
  message: T,
  callbacks: {
    queued: boolean
    getQueued: (roomId: string) => T[]
    setQueued: (roomId: string, messages: T[]) => void
    send: () => Promise<unknown>
    sent: () => void
    /** True when sending the message again is pointless, so it must not stay in the queue. */
    isRefused?: (error: any) => boolean
    failed: (error: any) => void
    settled?: () => void
  }
) {
  try {
    await callbacks.send()
    callbacks.setQueued(
      message.roomId,
      callbacks.getQueued(message.roomId).filter((item) => item.id !== message.id)
    )
    callbacks.sent()
  } catch (error) {
    const queue = callbacks.getQueued(message.roomId)
    const others = queue.filter((item) => item.id !== message.id)
    const failedMessage = { ...message, failed: true, attempts: (message.attempts || 0) + 1 }
    // A queued record may already have been reconciled against persisted history.
    callbacks.setQueued(
      message.roomId,
      callbacks.isRefused?.(error)
        ? others
        : callbacks.queued
          ? queue.map((item) => (item.id === message.id ? failedMessage : item))
          : [failedMessage, ...others]
    )
    callbacks.failed(error)
  } finally {
    callbacks.settled?.()
  }
}
