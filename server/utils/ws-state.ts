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

// Map to store peer authentication status
export const peerContext = new Map<any, PeerContext>()

/** Forgets who a peer belongs to and closes its socket. */
export function disconnectPeer(peer: any) {
  peerContext.delete(peer)
  try {
    peer.close(1008, 'Account unavailable')
  } catch (e) {
    console.error('Failed to close WS peer:', e)
  }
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
