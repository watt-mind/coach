import { createError } from 'h3'
import type { H3Event } from 'h3'
import { prisma } from '../db'
import { logAction } from '../audit'
import { ACCOUNT_DEACTIVATED_EVENT, sendToUser } from '../ws-state'

interface AccountDeactivationActor {
  id: string
  email?: string | null
}

interface DeactivateAccountOptions {
  userId: string
  actor: AccountDeactivationActor
  reason?: string | null
  event?: H3Event
}

interface ReactivateAccountOptions {
  userId: string
  actor: AccountDeactivationActor
  event?: H3Event
}

/** Deletes all credential material so pre-existing tokens/keys cannot be reused. */
export function revokeCredentials(userId: string) {
  return [
    prisma.session.deleteMany({ where: { userId } }),
    prisma.oAuthToken.deleteMany({ where: { userId } }),
    prisma.oAuthAuthCode.deleteMany({ where: { userId } }),
    prisma.apiKey.deleteMany({ where: { userId } })
  ]
}

export async function deactivateAccount(options: DeactivateAccountOptions) {
  const { userId, actor, reason, event } = options

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      deactivatedAt: true
    }
  })

  if (!user) {
    throw createError({
      statusCode: 404,
      statusMessage: 'User not found'
    })
  }

  if (user.deactivatedAt) {
    // Accounts deactivated earlier may still hold credentials.
    await prisma.$transaction(revokeCredentials(userId))

    return {
      success: true,
      alreadyDeactivated: true,
      deactivatedAt: user.deactivatedAt,
      message: 'Account already deactivated'
    }
  }

  const deactivatedAt = new Date()

  // All or nothing: a failed deletion must not leave the account marked as deactivated.
  await prisma.$transaction([
    prisma.user.update({
      where: { id: userId },
      data: {
        deactivatedAt,
        deactivationReason: reason?.trim() || null
      }
    }),
    ...revokeCredentials(userId)
  ])

  // Best effort: open sockets also check the account before each chat message.
  try {
    await sendToUser(userId, { type: ACCOUNT_DEACTIVATED_EVENT })
  } catch (error) {
    console.error('Failed to announce account deactivation:', error)
  }

  await logAction({
    userId,
    action: 'ADMIN_USER_ACCOUNT_DEACTIVATED',
    resourceType: 'User',
    resourceId: userId,
    metadata: {
      actorUserId: actor.id,
      actorEmail: actor.email || null,
      reason: reason?.trim() || null,
      deactivatedAt: deactivatedAt.toISOString()
    },
    event
  })

  return {
    success: true,
    deactivatedAt,
    message: 'Account deactivated'
  }
}

export async function reactivateAccount(options: ReactivateAccountOptions) {
  const { userId, actor, event } = options

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      deactivatedAt: true
    }
  })

  if (!user) {
    throw createError({
      statusCode: 404,
      statusMessage: 'User not found'
    })
  }

  if (!user.deactivatedAt) {
    return {
      success: true,
      alreadyActive: true,
      message: 'Account already active'
    }
  }

  // Credentials from before the deactivation must not work again.
  await prisma.$transaction([
    ...revokeCredentials(userId),
    prisma.user.update({
      where: { id: userId },
      data: {
        deactivatedAt: null,
        deactivationReason: null
      }
    })
  ])

  await logAction({
    userId,
    action: 'ADMIN_USER_ACCOUNT_REACTIVATED',
    resourceType: 'User',
    resourceId: userId,
    metadata: {
      actorUserId: actor.id,
      actorEmail: actor.email || null
    },
    event
  })

  return {
    success: true,
    message: 'Account reactivated'
  }
}
