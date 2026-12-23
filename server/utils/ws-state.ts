import { publishRealtimeEvent } from './realtime-bus'
import { logRealtimeEvent } from './realtime-logger'
import { wsAuthHasScopes } from './ws-auth'

/** Sent when an account is deactivated; every peer of that user is then disconnected. */
export const ACCOUNT_DEACTIVATED_EVENT = 'account_deactivated'

export type PeerContext = {
  userId?: string
  /** Signed-in account when it is viewing as `userId`. */
  actorId?: string
  /** `null` = unrestricted (session / API key). */
  scopes?: string[] | null
  /** Pending `authenticate` request, so later messages wait for its result. */
  authenticating?: Promise<void>
}

// Peers that presented a valid token. Deliveries scan only this map.
export const peerContext = new Map<any, PeerContext>()

/** How long a new socket may take to present a valid token. Failed attempts do not extend it. */
export const WS_AUTH_DEADLINE_MS = 30 * 1000

/**
 * Most sockets per process that may wait for authentication. Clients need about a second, so the
 * oldest make room. Not counted per address: many clients can share one behind a proxy.
 */
export const WS_MAX_PENDING_PEERS = 1000

/** Sockets that have not presented a valid token yet, oldest first, with their deadline. */
export const pendingPeers = new Map<any, ReturnType<typeof setTimeout>>()

function closePeer(peer: any, reason: string) {
  try {
    peer.close(1008, reason)
  } catch (e) {
    console.error('Failed to close WS peer:', e)
  }
}

/** Forgets a socket without closing it. */
export function forgetPeer(peer: any) {
  clearTimeout(pendingPeers.get(peer))
  pendingPeers.delete(peer)
  peerContext.delete(peer)
}

/** Registers a new socket, which must authenticate before its deadline. */
export function addPendingPeer(peer: any) {
  if (pendingPeers.size >= WS_MAX_PENDING_PEERS) {
    const [oldest] = pendingPeers.keys()
    forgetPeer(oldest)
    closePeer(oldest, 'Too many unauthenticated connections')
  }
  const deadline = setTimeout(() => {
    forgetPeer(peer)
    closePeer(peer, 'Authentication timeout')
  }, WS_AUTH_DEADLINE_MS)
  deadline.unref?.()
  pendingPeers.set(peer, deadline)
}

/** Context of a peer that presented a valid token, or undefined when its socket is gone. */
export function admitPeer(peer: any): PeerContext | undefined {
  if (pendingPeers.has(peer)) {
    forgetPeer(peer)
    peerContext.set(peer, {})
  }
  return peerContext.get(peer)
}

/** Forgets who a peer belongs to and closes its socket. */
export function disconnectPeer(peer: any) {
  forgetPeer(peer)
  closePeer(peer, 'Account unavailable')
}

function peerCanReceive(ctx: PeerContext, data: any): boolean {
  const type = typeof data?.type === 'string' ? data.type : ''
  // Chat realtime is privileged — require chat:read (same as REST chat GETs).
  if (type.startsWith('chat_')) {
    return wsAuthHasScopes(ctx.scopes, ['chat:read'])
  }
  // Match notification REST GET permissions on direct and bus delivery.
  if (type === 'notification_new') {
    return wsAuthHasScopes(ctx.scopes, ['profile:read'])
  }
  return true
}

export function sendToUserLocal(userId: string, data: any) {
  const message = JSON.stringify(data)
  let deliveredCount = 0

  for (const [peer, ctx] of peerContext.entries()) {
    // Deactivation also closes the sockets this account opened while viewing as someone else.
    const isTarget =
      ctx.userId === userId || (data?.type === ACCOUNT_DEACTIVATED_EVENT && ctx.actorId === userId)
    if (isTarget && peerCanReceive(ctx, data)) {
      try {
        peer.send(message)
        deliveredCount += 1
      } catch (e) {
        console.error(`Failed to send WS message to user ${userId}:`, e)
      }
      if (data?.type === ACCOUNT_DEACTIVATED_EVENT) disconnectPeer(peer)
    }
  }

  logRealtimeEvent(data?.channel || 'ws', 'local_deliver', {
    userId,
    type: data?.type,
    deliveredCount,
    reason: data?.event?.reason,
    entityType: data?.event?.entityType,
    entityId: data?.event?.entityId,
    runId: data?.runId
  })

  return deliveredCount
}

/**
 * Sends a WebSocket message to all active connections for a specific user.
 * This should only be used from within the same process as the WebSocket server.
 */
export async function sendToUser(userId: string, data: any) {
  sendToUserLocal(userId, data)
  await publishRealtimeEvent(userId, data)
}
