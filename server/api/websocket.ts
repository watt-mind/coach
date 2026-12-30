import { defineWebSocketHandler } from 'h3'
import { prisma } from '../utils/db'
import { verifyWsToken, wsAuthHasScopes } from '../utils/ws-auth'
import type { WsAuthResult } from '../utils/ws-auth'
import { checkQuota } from '../utils/quotas/engine'
import { countOpenChatTurns } from '../utils/chat/open-turns'
import {
  addPendingPeer,
  admitPeer,
  disconnectPeer,
  forgetPeer,
  peerContext
} from '../utils/ws-state'
import type { PeerContext } from '../utils/ws-state'
import { chatService } from '../utils/services/chatService'
import { chatTurnService } from '../utils/services/chatTurnService'
import { coachingRepository } from '../utils/repositories/coachingRepository'
import { formatErrorForLog } from '../utils/errorFormatter'

export default defineWebSocketHandler({
  open(peer) {
    addPendingPeer(peer)
    peer.send(JSON.stringify({ type: 'welcome', message: 'Connected to Coach Watts WebSocket' }))
  },

  async message(peer, message) {
    const text = message.text()

    if (text === 'ping') {
      peer.send(JSON.stringify({ type: 'pong', timestamp: new Date().toISOString() }))
      return
    }

    try {
      const data = JSON.parse(text)

      if (data.type === 'authenticate') {
        const auth = verifyWsToken(data.token)
        if (auth) {
          const ctx = admitPeer(peer)
          if (!ctx) return
          ctx.authenticating = authenticatePeer(peer, ctx, auth)
          await ctx.authenticating
        } else {
          peer.send(
            JSON.stringify({
              type: 'error',
              code: 'INVALID_TOKEN',
              message: 'Invalid authentication token'
            })
          )
        }
        return
      }

      if (data.type === 'chat_message') {
        await peerContext.get(peer)?.authenticating
        const ctx = peerContext.get(peer)
        if (!ctx?.userId) {
          peer.send(
            JSON.stringify({
              type: 'error',
              code: 'UNAUTHORIZED',
              message: 'Authentication required for chat'
            })
          )
          return
        }

        if (!wsAuthHasScopes(ctx.scopes, ['chat:write'])) {
          peer.send(
            JSON.stringify({
              type: 'error',
              code: 'INSUFFICIENT_SCOPE',
              message: 'Insufficient permissions. Required scopes: chat:write'
            })
          )
          return
        }

        const { roomId, content, replyMessage } = data
        if (!roomId || !content) return

        let refusal: Refusal | null
        try {
          refusal = await findRefusal(ctx.userId, ctx)
        } catch (error) {
          console.error('WebSocket account check failed:', formatErrorForLog(error))
          peer.send(
            JSON.stringify({
              type: 'error',
              roomId,
              code: 'CHAT_ERROR',
              message: 'Could not process the message. Please try again.'
            })
          )
          return
        }
        if (refusal) {
          rejectPeer(peer, refusal)
          return
        }

        await handleChatMessage(peer, ctx.userId, roomId, content, replyMessage, ctx)
      }
    } catch (error) {
      console.error('WebSocket message error:', error)
    }
  },

  close(peer) {
    forgetPeer(peer)
  },

  error() {
    // WebSocket errors are handled by the peer/client.
  }
})

const REFUSALS = {
  ACCOUNT_DEACTIVATED: 'This account is no longer active',
  ACCESS_REVOKED: 'This app no longer has access to the account',
  COACHING_ACCESS_REVOKED: 'Coaching access to this athlete is no longer active'
}
type Refusal = keyof typeof REFUSALS

/** Why the socket may no longer act for this user, or null if it may. */
async function findRefusal(
  userId: string,
  { actorId, appId, isCoaching }: Pick<PeerContext, 'actorId' | 'appId' | 'isCoaching'>
): Promise<Refusal | null> {
  if (actorId && !(await isAccountActive(actorId))) return 'ACCOUNT_DEACTIVATED'
  if (!(await isAccountActive(userId))) return 'ACCOUNT_DEACTIVATED'
  if (appId && !(await hasAppToken(userId, appId))) return 'ACCESS_REVOKED'
  if (isCoaching && actorId && !(await coachingRepository.checkRelationship(actorId, userId))) {
    return 'COACHING_ACCESS_REVOKED'
  }
  return null
}

/** Revoking an app deletes its tokens. */
async function hasAppToken(userId: string, appId: string): Promise<boolean> {
  const token = await prisma.oAuthToken.findFirst({
    where: { userId, appId },
    select: { id: true }
  })
  return !!token
}

async function isAccountActive(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { deactivatedAt: true }
  })
  return !!user && !user.deactivatedAt
}

function rejectPeer(peer: any, code: Refusal) {
  peer.send(JSON.stringify({ type: 'error', code, message: REFUSALS[code] }))
  disconnectPeer(
    peer,
    code === 'ACCESS_REVOKED' || code === 'COACHING_ACCESS_REVOKED' ? 'Access revoked' : undefined
  )
}

async function authenticatePeer(peer: any, ctx: PeerContext, auth: WsAuthResult) {
  // Known before the lookup, so that a revocation or deactivation meanwhile still closes the
  // socket. Without scopes it receives nothing else yet.
  const { userId, actorId, appId, isCoaching, scopes } = auth
  Object.assign(ctx, { userId, actorId, appId, isCoaching, scopes: undefined })
  let refusal: Refusal | null
  try {
    refusal = await findRefusal(userId, auth)
  } catch (error) {
    // Closing makes clients reconnect with a new token.
    console.error('WebSocket account check failed:', formatErrorForLog(error))
    disconnectPeer(peer)
    return
  }
  // The socket may have closed during the lookup.
  if (peerContext.get(peer) !== ctx) return

  if (refusal) {
    rejectPeer(peer, refusal)
    return
  }
  Object.assign(ctx, { userId, actorId, appId, isCoaching, scopes })
  peer.send(JSON.stringify({ type: 'authenticated', userId }))
}

async function handleChatMessage(
  peer: any,
  userId: string,
  roomId: string,
  content: string,
  replyMessage?: any,
  actor?: Pick<PeerContext, 'actorId' | 'isCoaching'>
) {
  try {
    await checkQuota(userId, 'chat_ws', { reserved: await countOpenChatTurns(userId) })
    await chatService.validateRoomAccess(userId, roomId)
    const replyToId = await chatService.resolveReplyToId(roomId, replyMessage?._id)

    const userMessage = await chatService.saveUserMessage({
      userId,
      roomId,
      content,
      role: 'user',
      replyToId
    })

    if (!userMessage) {
      peer.send(
        JSON.stringify({
          type: 'error',
          message: 'Failed to save message'
        })
      )
      return
    }

    peer.send(
      JSON.stringify({
        type: 'chat_message_saved',
        roomId,
        messageId: userMessage.id,
        content: userMessage.content,
        createdAt: userMessage.createdAt
      })
    )

    let turn = await chatTurnService.findLatestTurnForMessage(userMessage.id)

    if (!turn) {
      turn = await chatTurnService.createTurn({
        roomId,
        userId,
        userMessageId: userMessage.id,
        request: {
          messages: await chatTurnService.buildStableRequestMessages(roomId, userMessage.id, 25),
          replyMessage,
          lastMessageId: userMessage.id,
          content,
          coachingContext: {
            actorUserId: actor?.actorId || userId,
            isCoaching: Boolean(actor?.isCoaching)
          }
        }
      })

      await prisma.chatMessage.update({
        where: { id: userMessage.id },
        data: {
          turnId: turn.id,
          metadata: {
            ...((userMessage.metadata as any) || {}),
            turnId: turn.id,
            turnStatus: turn.status
          } as any
        }
      })

      await chatTurnService.enqueueTurn(turn.id, userId)
    }

    peer.send(
      JSON.stringify({
        type: 'chat_turn_queued',
        roomId,
        turnId: turn.id,
        status: turn.status
      })
    )
  } catch (error: any) {
    console.error('[WS Chat] Error:', formatErrorForLog(error))
    peer.send(
      JSON.stringify({
        type: 'error',
        roomId,
        code: 'CHAT_ERROR',
        message: error.message || 'An error occurred during chat processing'
      })
    )
  }
}
