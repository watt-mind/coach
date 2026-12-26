import { createError } from 'h3'
import { Prisma } from '@prisma/client'
import Stripe from 'stripe'
import { prisma } from '../db'
import { logAction } from '../audit'
import { dispatchTask } from '../task-dispatcher'
import { registerTaskHandler } from '../task-registry'
import { deRegisterGarminUser } from '../garmin'
import { getAppleTokens, revokeAppleTokens } from '../apple-revoke'
import { deleteAllChatFiles } from '../chat-files'
import { getEmailTemplateDefinition } from '../email-template-registry'
import { revokeCredentials } from './accountDeactivationService'
import { EmailDeliveryService } from './emailDeliveryService'
import { getPriceProductId, LIVE_STRIPE_PRODUCT_IDS } from '../subscription-tier'
import { REDACTED_LLM_USAGE } from '../llm-usage-redaction'
import {
  PERSONAL_EMAIL_IDEMPOTENCY_KEY,
  REDACTED_EMAIL_DELIVERY
} from '../email-delivery-redaction'

const REDACTED_CHAT_MESSAGE = {
  content: '',
  senderId: '',
  files: Prisma.DbNull,
  metadata: Prisma.DbNull,
  seen: Prisma.DbNull
} satisfies Prisma.ChatMessageUncheckedUpdateManyInput

const REDACTED_AUDIT_LOG = {
  ipAddress: null,
  userAgent: null,
  metadata: Prisma.DbNull
} satisfies Prisma.AuditLogUncheckedUpdateManyInput

const REDACTED_SUPPORT_MESSAGE = {
  userId: null,
  email: null,
  name: null,
  subject: '',
  message: ''
} satisfies Prisma.SupportMessageUncheckedUpdateManyInput

type DeletionActorType = 'self' | 'admin'

const STRIPE_IDS = {
  stripeCustomerId: true,
  stripeSubscriptionId: true,
  providerSubscriptions: { where: { provider: 'STRIPE' }, select: { externalId: true } }
} as const

interface ScheduleAccountDeletionOptions {
  userId: string
  actor: {
    type: DeletionActorType
    id: string
    email?: string | null
  }
  event?: any
}

export async function scheduleAccountDeletion(options: ScheduleAccountDeletionOptions) {
  const { userId, actor, event } = options

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      ...STRIPE_IDS
    }
  })

  if (!user) {
    throw new Error('User not found')
  }

  // Before anything else, so that a failure leaves the account as it was. The worker may have no
  // Stripe key.
  try {
    await cancelStripeSubscriptions(user)
  } catch (error) {
    console.error('Account deletion not scheduled: Stripe could not be settled', { userId, error })
    throw createError({
      statusCode: 503,
      message: 'The subscription could not be canceled, so the account was not deleted. Try again.'
    })
  }

  // Read before the job starts, because it deletes them.
  const appleTokens = await getAppleTokens(userId)

  const handle = await dispatchTask(
    'delete-user-account',
    {
      userId,
      stripeSettled: true,
      notificationEmail: {
        requestedAt: new Date().toISOString(),
        initiatedBy: actor.type,
        actorEmail: actor.type === 'admin' ? actor.email || null : null
      }
    },
    {
      concurrencyKey: userId,
      tags: [`user:${userId}`]
    }
  )

  await logAction({
    userId,
    action:
      actor.type === 'admin'
        ? 'ADMIN_USER_ACCOUNT_DELETION_REQUESTED'
        : 'USER_ACCOUNT_DELETION_REQUESTED',
    resourceType: 'User',
    resourceId: userId,
    metadata: {
      jobId: handle.id,
      initiatedBy: actor.type,
      actorUserId: actor.id,
      ...(actor.type === 'admin' ? { actorEmail: actor.email || null } : {})
    },
    event
  })

  try {
    await prisma.$transaction(revokeCredentials(userId))
  } catch (error) {
    console.error('Failed to revoke sessions, tokens and API keys immediately', { userId, error })
  }

  // Here and not in the job, because a worker can run without the Apple key.
  await revokeAppleTokens(userId, appleTokens)

  return {
    success: true,
    jobId: handle.id,
    message: 'Account scheduled for deletion'
  }
}

// Background workers have no Nuxt runtime config, so `utils/stripe` cannot be used here.
const stripeEnv = (name: string) => process.env[`NUXT_${name}`] || process.env[name]

const STRIPE_PLAN_ENV = [
  'STRIPE_SUPPORTER_PRODUCT_ID',
  'STRIPE_SUPPORTER_MONTHLY_PRICE_ID',
  'STRIPE_SUPPORTER_ANNUAL_PRICE_ID',
  'STRIPE_SUPPORTER_MONTHLY_EUR_PRICE_ID',
  'STRIPE_SUPPORTER_ANNUAL_EUR_PRICE_ID',
  'STRIPE_PRO_PRODUCT_ID',
  'STRIPE_PRO_MONTHLY_PRICE_ID',
  'STRIPE_PRO_ANNUAL_PRICE_ID',
  'STRIPE_PRO_MONTHLY_EUR_PRICE_ID',
  'STRIPE_PRO_ANNUAL_EUR_PRICE_ID'
]

/** Our checkout stamps its sessions with the user id, which also identifies retired plans. */
async function wasBoughtByUser(stripe: Stripe, subscriptionId: string, userId: string) {
  const sessions = await stripe.checkout.sessions.list({ subscription: subscriptionId, limit: 1 })
  return sessions.data.some((session) => session.metadata?.userId === userId)
}

const isMissingInStripe = (error: any) => error?.code === 'resource_missing'

/** An open checkout page would otherwise still take a payment for the deleted account. */
async function expireOpenCheckouts(stripe: Stripe, customerId: string, userId: string) {
  let open: Stripe.Checkout.Session[]
  try {
    open = (
      await stripe.checkout.sessions.list({ customer: customerId, status: 'open', limit: 100 })
    ).data
  } catch (error) {
    if (isMissingInStripe(error)) return
    throw error
  }

  for (const session of open) {
    if (session.metadata?.userId !== userId) continue
    try {
      await stripe.checkout.sessions.expire(session.id)
    } catch (error) {
      // Paid or expired since the list was read: the subscriptions are listed after this.
      const current = await stripe.checkout.sessions.retrieve(session.id)
      if (current.status === 'open') throw error
    }
  }
}

/**
 * End the web subscriptions and unfinished checkouts of an account that is about to be
 * deleted. Throws when Stripe fails or is not configured, because the user row is the only link to them.
 *
 * The Stripe account is shared with other applications and a stored id can come from a plan
 * recognised by name. So only subscriptions to a configured product or price are canceled, and
 * stored ones that were bought through this user's own checkout.
 */
async function cancelStripeSubscriptions(
  user: {
    id: string
    stripeCustomerId: string | null
    stripeSubscriptionId: string | null
    providerSubscriptions: { externalId: string }[]
  },
  { alreadySettled = false } = {}
) {
  const storedIds = new Set(
    [user.stripeSubscriptionId, ...user.providerSubscriptions.map((row) => row.externalId)].filter(
      (id): id is string => Boolean(id?.startsWith('sub_'))
    )
  )
  if (!user.stripeCustomerId && storedIds.size === 0) return

  const secretKey = stripeEnv('STRIPE_SECRET_KEY')
  if (!secretKey) {
    if (alreadySettled) return
    // Without the row nobody could find a subscription that keeps charging.
    throw new Error('Stripe is not configured, so subscriptions cannot be checked')
  }
  const stripe = new Stripe(secretKey, {
    apiVersion: '2025-12-15.clover' as any,
    // The athlete waits for this; the job has its own attempts.
    timeout: 10_000,
    maxNetworkRetries: 1
  })

  const subscriptions = new Map<string, Stripe.Subscription>()
  if (user.stripeCustomerId) {
    // First, so that a checkout paid meanwhile is in the subscriptions listed below.
    await expireOpenCheckouts(stripe, user.stripeCustomerId, user.id)

    try {
      const listed = stripe.subscriptions.list({
        customer: user.stripeCustomerId,
        status: 'all',
        limit: 100
      })
      for await (const subscription of listed) subscriptions.set(subscription.id, subscription)
    } catch (error) {
      if (!isMissingInStripe(error)) throw error
    }
  }
  for (const id of storedIds) {
    if (subscriptions.has(id)) continue
    try {
      subscriptions.set(id, await stripe.subscriptions.retrieve(id))
    } catch (error) {
      if (!isMissingInStripe(error)) throw error
    }
  }

  const markCustomerDeleted = async () => {
    if (!user.stripeCustomerId) return
    try {
      await stripe.customers.update(user.stripeCustomerId, {
        metadata: { coachWattsDeletedUserId: user.id }
      })
    } catch (error) {
      if (!isMissingInStripe(error)) {
        console.warn('Failed to mark Stripe customer for deleted account', {
          userId: user.id,
          customerId: user.stripeCustomerId,
          error
        })
      }
    }
  }

  const live = [...subscriptions.values()].filter(
    (item) => !['canceled', 'incomplete_expired'].includes(item.status)
  )
  if (live.length === 0) {
    await markCustomerDeleted()
    return
  }

  const planIds = new Set(STRIPE_PLAN_ENV.map(stripeEnv).filter(Boolean))
  if (planIds.size === 0) throw new Error('No Stripe product or price ids are configured')
  for (const id of Object.values(LIVE_STRIPE_PRODUCT_IDS).flat()) planIds.add(id)

  for (const subscription of live) {
    const items = subscription.items.data
    const isCoachWatts =
      items.length > 0 &&
      items.every(
        ({ price }) => planIds.has(price.id) || planIds.has(getPriceProductId(price.product) ?? '')
      )
    if (!isCoachWatts) {
      if (!storedIds.has(subscription.id)) continue
      if (!(await wasBoughtByUser(stripe, subscription.id, user.id))) {
        console.error(
          'Stripe subscription of a deleted account has an unknown plan; not canceled',
          {
            userId: user.id,
            subscriptionId: subscription.id
          }
        )
        continue
      }
    }

    try {
      await stripe.subscriptions.cancel(subscription.id, { invoice_now: false, prorate: false })
    } catch (error) {
      if (!isMissingInStripe(error)) throw error
    }
    console.log('Canceled Stripe subscription before account deletion', {
      userId: user.id,
      subscriptionId: subscription.id
    })
  }

  await markCustomerDeleted()
}

export async function runDeleteUserAccount(payload: {
  userId: string
  /** The request that scheduled the deletion already ended the Stripe subscriptions. */
  stripeSettled?: boolean
  notificationEmail?: {
    requestedAt: string
    initiatedBy: 'self' | 'admin'
    actorEmail?: string | null
  }
}) {
  const { userId, stripeSettled, notificationEmail } = payload

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        ...STRIPE_IDS
      }
    })

    if (!user) {
      // A second request can still be waiting when the first one finishes.
      console.log('Account is already deleted', { userId })
      return { success: true, userId }
    }

    // Again if this worker has a Stripe key, for a checkout that was paid meanwhile.
    await cancelStripeSubscriptions(user, { alreadySettled: stripeSettled })

    const garminIntegration = await prisma.integration.findFirst({
      where: { userId, provider: 'garmin' }
    })
    if (garminIntegration) {
      try {
        await deRegisterGarminUser(garminIntegration)
      } catch (error) {
        console.warn('Garmin deregistration failed during account deletion; continuing', {
          userId,
          error
        })
      }
    }

    if (notificationEmail) {
      const template = getEmailTemplateDefinition('AccountDeletionScheduled')

      if (template) {
        try {
          await EmailDeliveryService.runSendEmail({
            userId: user.id,
            templateKey: 'AccountDeletionScheduled',
            eventKey: 'ACCOUNT_DELETION_SCHEDULED',
            audience: 'TRANSACTIONAL',
            subject: template.defaultSubject,
            props: {
              name: user.name || 'Athlete',
              requestedAt: notificationEmail.requestedAt,
              initiatedBy: notificationEmail.initiatedBy,
              actorEmail: notificationEmail.actorEmail || null
            },
            idempotencyKey: `account-deletion-scheduled:${user.id}:${notificationEmail.requestedAt}`
          })
        } catch (error) {
          console.error('Failed to send account deletion email', { userId, error })
        }
      }
    }

    // Throws and is tried again, because nothing points to the files once the user is gone.
    await deleteAllChatFiles(userId)

    // Invitations can have been sent to the address before the account existed.
    // The match without case is a LIKE pattern in Postgres, so its wildcards are escaped.
    const toEmail = {
      equals: user.email.replace(/[\\%_]/g, '\\$&'),
      mode: 'insensitive' as const
    }
    const deliveries = { OR: [{ userId }, { userId: null, toEmail }] }
    const supportMessages = { OR: [{ userId }, { userId: null, email: toEmail }] }

    // Rooms go with their messages. In shared rooms the others keep the conversation, without the
    // texts of this user. Not part of the transaction: finding the messages can take longer than
    // its limit, and a repeated run just finds less to do.
    const soloRooms = { users: { some: { userId }, every: { userId } } }
    await prisma.chatRoom.deleteMany({ where: soloRooms })
    await prisma.chatMessage.updateMany({
      where: { senderId: userId },
      data: REDACTED_CHAT_MESSAGE
    })

    // The lock keeps new usage and email rows of the user out until the account is gone.
    await prisma.$transaction([
      prisma.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`,
      prisma.llmUsage.updateMany({ where: { userId }, data: REDACTED_LLM_USAGE }),
      prisma.emailDelivery.updateMany({
        where: { AND: [deliveries, PERSONAL_EMAIL_IDEMPOTENCY_KEY] },
        data: { idempotencyKey: null }
      }),
      prisma.emailDelivery.updateMany({ where: deliveries, data: REDACTED_EMAIL_DELIVERY }),
      prisma.supportMessage.updateMany({
        where: supportMessages,
        data: REDACTED_SUPPORT_MESSAGE
      }),
      // What admins did to the account stays, with the details of the admin.
      prisma.auditLog.updateMany({
        where: { userId, NOT: { action: { startsWith: 'admin', mode: 'insensitive' } } },
        data: REDACTED_AUDIT_LOG
      }),
      // Again for a room that was opened meanwhile.
      prisma.chatRoom.deleteMany({ where: soloRooms }),
      // The owned teams go with the user, and their groups go too, as when a team is deleted.
      // The lock holds off groups being added to those teams meanwhile.
      prisma.$queryRaw`SELECT "id" FROM "Team" WHERE "ownerId" = ${userId} FOR UPDATE`,
      prisma.athleteGroup.deleteMany({ where: { team: { ownerId: userId } } }),
      prisma.user.delete({ where: { id: userId } })
    ])

    return {
      success: true,
      userId
    }
  } catch (error) {
    console.error('Failed to delete user', { userId, error })
    throw error
  }
}

registerTaskHandler('delete-user-account', runDeleteUserAccount)
