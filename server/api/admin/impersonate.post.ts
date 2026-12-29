import { z } from 'zod'
import { defineEventHandler, createError, readBody, setCookie } from 'h3'
import {
  createImpersonationCookie,
  IMPERSONATED_USER_COOKIE,
  IMPERSONATION_META_COOKIE
} from '../../utils/impersonation'
import { isHttpsRequest } from '../../utils/app-web-handoff'
import { getServerSession } from '../../utils/session'
import { prisma } from '../../utils/db'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  const user = session?.user as any

  // Strict admin check
  if (!user?.isAdmin) {
    throw createError({
      statusCode: 403,
      statusMessage: 'Forbidden'
    })
  }

  const { userId } = (await readBody(event)) ?? {}

  if (!userId) {
    throw createError({
      statusCode: 400,
      statusMessage: 'User ID is required'
    })
  }

  const actorId = user.originalUserId || user.id
  const actorEmail = user.originalUserEmail || user.email
  if (actorId === userId) {
    throw createError({
      statusCode: 400,
      statusMessage: 'You cannot impersonate your own account'
    })
  }

  const userToImpersonate = await prisma.user.findUnique({
    where: { id: userId }
  })

  if (!userToImpersonate) {
    throw createError({
      statusCode: 404,
      statusMessage: 'User not found'
    })
  }

  const impersonationCookie = createImpersonationCookie(event, userId)
  if (!impersonationCookie) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Unauthorized'
    })
  }

  console.log('[Impersonate] Admin', actorId, 'impersonating', userToImpersonate.id)

  // Set impersonation cookie - this is what the session utility checks for.
  // It only applies to the sign-in session that started the impersonation.
  setCookie(event, IMPERSONATED_USER_COOKIE, impersonationCookie, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttpsRequest(event),
    path: '/',
    maxAge: 3600 // 1 hour
  })

  // Set metadata cookie for frontend (NOT httpOnly so frontend can read it)
  setCookie(
    event,
    IMPERSONATION_META_COOKIE,
    JSON.stringify({
      adminId: actorId,
      adminEmail: actorEmail,
      impersonatedUserId: userId,
      impersonatedUserEmail: userToImpersonate.email
    }),
    {
      httpOnly: false,
      sameSite: 'lax',
      secure: isHttpsRequest(event),
      path: '/',
      maxAge: 3600
    }
  )

  console.log('[Impersonate] Set impersonation cookie for user:', userId)

  return { success: true }
})
