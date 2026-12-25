import { publishRealtimeEvent } from './realtime-bus'
import { logRealtimeEvent } from './realtime-logger'
import { wsAuthHasScopes } from './ws-auth'
import { requiredScopesForWsEvent } from './ws-event-scopes'

/** Sent when an account is deactivated; every peer of that user is then disconnected. */
export const ACCOUNT_DEACTIVATED_EVENT = 'account_deactivated'

/** Sent when earlier access to an account ends; every peer of that user is then disconnected. */
export const ACCESS_RESET_EVENT = 'access_reset'

/** Sent with an `appId` when a user revokes an app; the app's peers are then disconnected. */
export const APP_ACCESS_REVOKED_EVENT = 'app_access_revoked'

/** Sent with an `actorId` when a coaching relationship ends or is suspended; that coach's peers for the athlete are disconnected. */
export const COACHING_ACCESS_REVOKED_EVENT = 'coaching_access_revoked'

export type PeerContext = {
  userId?: string
  /** Signed-in account when it is viewing as `userId`. */
  actorId?: string
  /** App whose OAuth token opened the socket. */
  appId?: string
  /** True when the socket belongs to a coach acting as `userId`. */
  isCoaching?: boolean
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
export function disconnectPeer(peer: any, reason = 'Account unavailable') {
  forgetPeer(peer)
  closePeer(peer, reason)
}

function isTarget(ctx: PeerContext, userId: string, data: any): boolean {
  // These also close the sockets this account opened while viewing as someone else.
  const endsAllAccess =
    data?.type === ACCOUNT_DEACTIVATED_EVENT || data?.type === ACCESS_RESET_EVENT
  if (endsAllAccess && ctx.actorId === userId) return true
  if (ctx.userId !== userId) return false
  if (data?.type === COACHING_ACCESS_REVOKED_EVENT) {
    return Boolean(ctx.isCoaching && (!data.actorId || ctx.actorId === data.actorId))
  }
  return data?.type !== APP_ACCESS_REVOKED_EVENT || (!!ctx.appId && ctx.appId === data.appId)
}

function peerCanReceive(ctx: PeerContext, data: any): boolean {
  if (ctx.scopes === null) return true
  const requiredScopes = requiredScopesForWsEvent(data)
  return requiredScopes !== null && wsAuthHasScopes(ctx.scopes, requiredScopes)
}

export function sendToUserLocal(userId: string, data: any) {
  const message = JSON.stringify(data)
  let deliveredCount = 0

  for (const [peer, ctx] of peerContext.entries()) {
    if (isTarget(ctx, userId, data) && peerCanReceive(ctx, data)) {
      try {
        peer.send(message)
        deliveredCount += 1
      } catch (e) {
        console.error(`Failed to send WS message to user ${userId}:`, e)
      }
      if (data?.type === ACCOUNT_DEACTIVATED_EVENT) disconnectPeer(peer)
      if (
        data?.type === ACCESS_RESET_EVENT ||
        data?.type === APP_ACCESS_REVOKED_EVENT ||
        data?.type === COACHING_ACCESS_REVOKED_EVENT
      ) {
        disconnectPeer(peer, 'Access revoked')
      }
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
