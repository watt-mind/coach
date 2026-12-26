import { z } from 'zod'
import type {
  Prisma,
  ProviderSubscription,
  ProviderSubscriptionStatus,
  SubscriptionEnvironment
} from '@prisma/client'
import { prisma } from '../../utils/db'
import { isUniqueConstraintError } from '../../utils/invite-code'
import { auditLogRepository } from '../../utils/repositories/auditLogRepository'
import {
  ensureLegacyStripeSubscription,
  findRecordedTier,
  normalizeRevenueCatStatus,
  pickStripeSubscriptionId,
  providerFromRevenueCatStore,
  providerSubscriptionExternalId,
  recordRevenueCatSubscription,
  resolveProviderProductTier,
  revenueCatAccessEnd
} from '../../utils/provider-subscriptions'
import {
  fetchRevenueCatSubscriber,
  hasRunningStorePlan,
  reconcileRevenueCatSubscriber
} from '../../utils/revenuecat'
import { preservePaidPlanWithoutStripeData } from '../../utils/old-stripe-plan'

type RevenueCatEvent = {
  id: string
  type: string
  event_timestamp_ms: number
  app_user_id?: string
  original_app_user_id?: string
  aliases?: string[]
  transferred_from?: string[]
  transferred_to?: string[]
  store?: string
  environment?: string
  product_id?: string
  entitlement_id?: string
  entitlement_ids?: string[]
  transaction_id?: string
  original_transaction_id?: string
  expiration_at_ms?: number | null
  grace_period_expiration_at_ms?: number | null
  auto_resume_at_ms?: number | null
  cancel_reason?: string | null
}

const toDate = (time?: number | null) => (time ? new Date(time) : null)

function eventStatus(event: RevenueCatEvent): ProviderSubscriptionStatus {
  if (event.type === 'SUBSCRIPTION_PAUSED') return 'PAUSED'
  if (event.type === 'EXPIRATION') return 'EXPIRED'
  if (event.type === 'CANCELLATION' && event.cancel_reason === 'CUSTOMER_SUPPORT') return 'REVOKED'
  return normalizeRevenueCatStatus({
    type: event.type,
    billingIssue: event.type === 'BILLING_ISSUE',
    gracePeriodEnd: toDate(event.grace_period_expiration_at_ms),
    unsubscribeDetected: event.type === 'CANCELLATION'
  })
}

async function rejectWebhook(action: string, metadata: Record<string, unknown>) {
  await auditLogRepository.log({ action, resourceType: 'SUBSCRIPTION', metadata })
}

/**
 * Local accounts of a transfer, destinations first: when a later account fails, access has
 * already moved, so nobody is left without it until the retry.
 */
async function findTransferAccounts(event: RevenueCatEvent) {
  const ids = [
    ...new Set([...(event.transferred_to ?? []), ...(event.transferred_from ?? [])].filter(Boolean))
  ]
  const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true } })
  const known = new Set(users.map((user) => user.id))
  return ids.filter((id) => known.has(id))
}

/**
 * Store the plan RevenueCat shows now. Fails when it does not list the product, so that the event
 * is delivered again instead of leaving a paid plan ended.
 */
async function reconcileStoreRow(
  { provider, externalId }: Pick<ProviderSubscription, 'provider' | 'externalId'>,
  userId: string,
  staleSince: Date | null
) {
  await reconcileRevenueCatSubscriber(userId, undefined, { keepMissing: true })
  const row = await prisma.providerSubscription.findUnique({
    where: { provider_externalId: { provider, externalId } }
  })
  if (row?.lastEventAt && (!staleSince || row.lastEventAt > staleSince)) return row
  throw createError({ statusCode: 503, message: 'RevenueCat did not confirm the current plan' })
}

/**
 * Store what each account of a transfer holds now. The plan has to end for the source, but an empty
 * answer can also mean the key of another project. So a source counts only once RevenueCat lists a
 * purchase at a destination, which can be an account we don't know.
 */
async function reconcileTransfer(event: RevenueCatEvent, accountIds: string[]) {
  const destinations = [...new Set((event.transferred_to ?? []).filter(Boolean))]
  const isSource = (id: string) =>
    Boolean(event.transferred_from?.includes(id)) && !destinations.includes(id)
  // Only the event of a transfer promises a purchase.
  let isConfirmed = event.type !== 'TRANSFER'
  const receivers = accountIds.filter((id) => !isSource(id))
  for (const id of receivers) {
    const { hasListed } = await reconcileRevenueCatSubscriber(id, undefined, { keepMissing: true })
    isConfirmed ||= hasListed
  }

  const sources: string[] = []
  for (const id of accountIds.filter(isSource)) {
    if (await hasRunningStorePlan(id)) sources.push(id)
  }
  if (receivers.length === 0 && sources.length === 0) return
  for (const id of destinations) {
    if (isConfirmed) break
    if (accountIds.includes(id)) continue
    const { subscriber } = await fetchRevenueCatSubscriber(id)
    isConfirmed = Object.keys(subscriber.subscriptions ?? {}).length > 0
  }
  if (!isConfirmed) {
    throw createError({ statusCode: 503, message: 'RevenueCat did not confirm the transfer' })
  }
  for (const id of sources) await reconcileRevenueCatSubscriber(id)
}

/** Run `confirm`, and record a failure: otherwise only the error rate of the webhook shows it. */
async function withConfirmationAudit<T>(
  userId: string,
  event: RevenueCatEvent,
  confirm: () => Promise<T>
): Promise<T> {
  try {
    return await confirm()
  } catch (error: any) {
    await auditLogRepository.log({
      userId,
      action: 'REVENUECAT_WEBHOOK_UNCONFIRMED',
      resourceType: 'SUBSCRIPTION',
      metadata: {
        eventId: event.id,
        eventType: event.type,
        statusCode: error?.statusCode ?? null
      }
    })
    throw error
  }
}

/** A worker that has not finished an event after this time was interrupted. */
const CLAIM_LEASE_MS = 2 * 60_000

/** `null` when the event was handled before. */
async function claimLifecycleEvent(input: {
  externalEventId: string
  eventType: string
  eventAt: Date
  environment: SubscriptionEnvironment
  payload: Prisma.InputJsonValue
}) {
  try {
    return await prisma.subscriptionLifecycleEvent.create({
      data: {
        externalEventId: input.externalEventId,
        eventType: input.eventType,
        eventAt: input.eventAt,
        environment: input.environment,
        payload: input.payload
      }
    })
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error
  }

  const claim = await prisma.subscriptionLifecycleEvent.findUnique({
    where: { externalEventId: input.externalEventId }
  })
  // The user is stored last.
  if (claim && (claim.userId || claim.eventType === 'TEST')) return null
  const { count } = await prisma.subscriptionLifecycleEvent.updateMany({
    where: {
      externalEventId: input.externalEventId,
      userId: null,
      createdAt: { lt: new Date(Date.now() - CLAIM_LEASE_MS) }
    },
    data: { createdAt: new Date() }
  })
  if (claim && count > 0) return claim
  // Not a success, so that RevenueCat delivers it again.
  throw createError({ statusCode: 409, message: 'RevenueCat event is still being processed' })
}

async function releaseLifecycleClaim(claimId: string) {
  try {
    await prisma.subscriptionLifecycleEvent.delete({ where: { id: claimId } })
  } catch (error) {
    // Already removed by a concurrent cleanup path.
    if ((error as { code?: string }).code === 'P2025') return
    throw error
  }
}

export default defineEventHandler(async (h3Event) => {
  const config = useRuntimeConfig()
  const expectedAuthorization = config.revenueCatWebhookAuthorization
  if (!expectedAuthorization || getHeader(h3Event, 'authorization') !== expectedAuthorization) {
    await rejectWebhook('REVENUECAT_WEBHOOK_REJECTED', { reason: 'invalid_authorization' })
    throw createError({ statusCode: 401, message: 'Invalid RevenueCat webhook authorization' })
  }
  const body = await readBody<{ api_version?: string; event?: RevenueCatEvent }>(h3Event)
  const event = body?.event
  if (!event?.id || !event.type || !event.event_timestamp_ms) {
    await rejectWebhook('REVENUECAT_WEBHOOK_REJECTED', { reason: 'invalid_payload' })
    throw createError({ statusCode: 400, message: 'Invalid RevenueCat webhook payload' })
  }
  const environment = event.environment === 'SANDBOX' ? 'SANDBOX' : 'PRODUCTION'
  if (environment === 'SANDBOX' && config.revenueCatAcceptSandbox !== 'true') {
    await rejectWebhook('REVENUECAT_WEBHOOK_REJECTED', {
      reason: 'sandbox_disabled',
      eventId: event.id
    })
    throw createError({ statusCode: 422, message: 'Sandbox RevenueCat events are disabled' })
  }

  const eventAt = new Date(event.event_timestamp_ms)
  const claim = await claimLifecycleEvent({
    externalEventId: event.id,
    eventType: event.type,
    eventAt,
    environment,
    payload: body as Prisma.InputJsonValue
  })
  if (!claim) {
    return { received: true, duplicate: true }
  }

  try {
    if (event.type === 'TEST') {
      return { received: true, test: true }
    }

    const provider = providerFromRevenueCatStore(event.store ?? '')
    const userCandidates = [
      event.app_user_id,
      event.original_app_user_id,
      ...(event.aliases ?? []),
      ...(event.transferred_to ?? [])
    ].filter((value): value is string => Boolean(value))
    const matchedUsers =
      userCandidates.length > 0
        ? await prisma.user.findMany({
            where: { id: { in: userCandidates } },
            select: { id: true, stripeSubscriptionId: true }
          })
        : []
    const usersById = new Map(matchedUsers.map((candidate) => [candidate.id, candidate]))
    const user = userCandidates.map((id) => usersById.get(id)).find(Boolean) ?? null

    if (['TRANSFER', 'TEMPORARY_ENTITLEMENT_GRANT'].includes(event.type)) {
      const accountIds = event.type === 'TRANSFER' ? await findTransferAccounts(event) : []
      if (accountIds.length === 0 && user) accountIds.push(user.id)

      if (accountIds.length > 0) {
        // RevenueCat decides what each account still holds.
        await withConfirmationAudit(accountIds[0]!, event, () =>
          reconcileTransfer(event, accountIds)
        )
        await prisma.subscriptionLifecycleEvent.update({
          where: { id: claim.id },
          data: { userId: accountIds[0], provider: provider ?? undefined }
        })
        for (const accountId of accountIds) {
          await auditLogRepository.log({
            userId: accountId,
            action: `REVENUECAT_WEBHOOK_${event.type}`,
            resourceType: 'SUBSCRIPTION',
            metadata: { eventId: event.id, reconciled: true }
          })
        }
        return { received: true, reconciled: true }
      }
    }

    // Only informs: it names the old plan and its end, in no fixed order with the purchase or
    // renewal event that reports the new plan.
    if (event.type === 'PRODUCT_CHANGE' && provider && user) {
      await prisma.subscriptionLifecycleEvent.update({
        where: { id: claim.id },
        data: { userId: user.id, provider }
      })
      await auditLogRepository.log({
        userId: user.id,
        action: 'REVENUECAT_WEBHOOK_PRODUCT_CHANGE',
        resourceType: 'SUBSCRIPTION',
        metadata: { eventId: event.id, provider, environment }
      })
      return { received: true }
    }

    if (!provider || !user || !event.product_id) {
      await rejectWebhook('REVENUECAT_WEBHOOK_REJECTED', {
        reason: !provider ? 'unknown_store' : !user ? 'unknown_user' : 'missing_product',
        eventId: event.id
      })
      throw createError({ statusCode: 422, message: 'RevenueCat event could not be mapped' })
    }

    const externalId = providerSubscriptionExternalId({
      userId: user.id,
      provider,
      productId: event.product_id,
      stripeSubscriptionId: user.stripeSubscriptionId,
      originalTransactionId: event.original_transaction_id,
      transactionId: event.transaction_id
    })
    const stripeId = pickStripeSubscriptionId(event.original_transaction_id, event.transaction_id)
    const status = eventStatus(event)

    let tier
    try {
      tier = resolveProviderProductTier(
        event.product_id,
        event.entitlement_ids ?? (event.entitlement_id ? [event.entitlement_id] : [])
      )
    } catch (error) {
      await rejectWebhook('REVENUECAT_PRODUCT_MAPPING_FAILED', {
        eventId: event.id,
        productId: event.product_id,
        environment
      })
      // Only a refund of a plan we already recorded can be applied without the mapping.
      tier =
        status === 'REVOKED'
          ? await findRecordedTier(user.id, provider, provider === 'STRIPE' ? stripeId : externalId)
          : null
      if (!tier) throw error
    }

    // A store row recomputes the plan, which would drop a Stripe plan that has no row yet.
    if (provider !== 'STRIPE') {
      await ensureLegacyStripeSubscription(user.id)
      await preservePaidPlanWithoutStripeData(user.id)
    }

    const result = await recordRevenueCatSubscription(
      {
        userId: user.id,
        provider,
        externalId,
        productId: event.product_id,
        tier,
        status,
        rawStatus: event.type,
        entitlementEnd: revenueCatAccessEnd(
          toDate(event.expiration_at_ms),
          toDate(event.grace_period_expiration_at_ms)
        ),
        autoRenew: !['CANCELLATION', 'EXPIRATION', 'SUBSCRIPTION_PAUSED'].includes(event.type),
        environment,
        lastEventId: event.id,
        lastEventAt: eventAt,
        metadata: {
          transactionId: event.transaction_id ?? null,
          originalTransactionId: event.original_transaction_id ?? null
        }
      },
      stripeId
    )
    if (result.unclear && result.subscription) {
      const { lastEventAt } = result.subscription
      result.subscription = await withConfirmationAudit(user.id, event, () =>
        reconcileStoreRow({ provider, externalId }, user.id, lastEventAt)
      )
    }
    await prisma.subscriptionLifecycleEvent.update({
      where: { id: claim.id },
      data: {
        providerSubscriptionId: result.subscription?.id,
        userId: user.id,
        provider
      }
    })
    await auditLogRepository.log({
      userId: user.id,
      action:
        result.stale && !result.unclear
          ? 'REVENUECAT_WEBHOOK_STALE'
          : `REVENUECAT_WEBHOOK_${event.type}`,
      resourceType: 'SUBSCRIPTION',
      resourceId: result.subscription?.id,
      metadata: {
        eventId: event.id,
        provider,
        environment,
        ...(result.unclear ? { reconciled: true } : {})
      }
    })
    if (result.unclear) return { received: true, reconciled: true }
    return { received: true, stale: result.stale }
  } catch (error) {
    await releaseLifecycleClaim(claim.id)
    throw error
  }
})
