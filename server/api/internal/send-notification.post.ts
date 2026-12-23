import { z } from 'zod'
import {
  authorizeInternalApiRequest,
  describeInternalAuthFailure
} from '../../utils/internal-api-token'
import { sendToUserLocal } from '../../utils/ws-state'

/**
 * Internal API to send a real-time WebSocket notification to a user.
 * This is used by Trigger.dev workers to bridge the gap between their isolated
 * process and the main Nuxt server which holds the active WebSocket connections.
 */
export default defineEventHandler(async (event) => {
  const incomingToken = getRequestHeader(event, 'x-internal-api-token')
  const auth = authorizeInternalApiRequest(incomingToken)

  if (!auth.ok) {
    // `diagnostics` holds nothing derived from either token's value.
    console.error(
      `[InternalNotification] 401 Unauthorized — ${describeInternalAuthFailure(auth.reason)}.`,
      auth.diagnostics
    )

    throw createError({
      statusCode: 401,
      statusMessage: 'Unauthorized',
      // Withheld from callers that sent no token, as in render-email.post.ts.
      ...(auth.diagnostics.callerTokenPresent ? { data: { reason: auth.reason } } : {})
    })
  }

  const body = await readBody(event)
  const { userId, data } = body

  if (!userId || !data) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Bad Request: userId and data are required'
    })
  }

  try {
    // Send via the memory-resident WebSocket connections
    const deliveredCount = sendToUserLocal(userId, data)

    return { success: true, deliveredCount }
  } catch (err: any) {
    console.error(`[InternalNotification] Error sending to user ${userId}:`, err)
    throw createError({
      statusCode: 500,
      statusMessage: `Failed to send notification: ${err.message}`
    })
  }
})
