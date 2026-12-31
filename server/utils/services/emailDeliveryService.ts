import { isTrialActive } from '../../../shared/effective-tier'
import { getUserLocalDate, formatDateUTC } from '../date'
import type { findAdviceToSend } from '../daily-recommendation-delivery'
import { dailyEmailProps, dailyRecommendationLocale } from '../daily-recommendation-i18n'
import { prisma } from '../db'
import { isUniqueConflict } from '../unique-conflict'
import { getResend } from '../email'
import { registerTaskHandler } from '../task-registry'
import { generateUnsubscribeToken } from '../unsubscribe-token'
import { EMAIL_TEMPLATE_REGISTRY, getEmailTemplateDefinition } from '../email-template-registry'
import {
  describeInternalAuthFailure,
  getInternalApiToken,
  parseInternalAuthFailureReason
} from '../internal-api-token'
import { localizedEmailProps } from '../email-body-i18n'
import { resolveEmailSubject } from '../email-i18n'
import { EmailNotSendableError } from '../integration-errors'
import type { Prisma, EmailAudience, EmailDelivery, EmailDeliveryStatus } from '@prisma/client'

/**
 * Statuses that mean Resend already accepted/processed the send. A delivery
 * in one of these states must never be re-dispatched, even if the caller
 * retries (e.g. via a Trigger.dev retry hitting the same idempotency key).
 */
const ALREADY_DISPATCHED_STATUSES: EmailDeliveryStatus[] = [
  'SENT',
  'DELIVERED',
  'OPENED',
  'CLICKED',
  'BOUNCED',
  'COMPLAINED',
  'UNSUBSCRIBED',
  'SUPPRESSED'
]

/** A `SENDING` row not updated for this long belongs to a worker that died. */
const STALE_SENDING_MS = 15 * 60 * 1000

/**
 * Oldest delivery that may be sent again automatically. Resend deduplicates an idempotency key for
 * 24 hours; after that a second send of an email it already accepted would reach the recipient.
 */
const STALE_SENDING_RETRY_MAX_AGE_MS = 23 * 60 * 60 * 1000

/** `errorCode` of an interrupted delivery that is too old to be sent again automatically. */
export const STALE_SENDING_EXPIRED = 'STALE_SENDING_EXPIRED'

const STALE_RECOVERY_BATCH_SIZE = 50

/** Pause between recovered emails: Resend accepts two requests per second by default. */
const STALE_RECOVERY_SEND_INTERVAL_MS = 600

/** The start of the event key of each email about one workout; its ID ends the key. */
const WORKOUT_EMAIL_EVENTS: Record<string, string> = {
  WorkoutReceived: 'WORKOUT_RECEIVED_',
  WorkoutAnalysisReady: 'WORKOUT_INSIGHTS_READY_',
  ThresholdUpdateDetected: 'THRESHOLD_UPDATE_'
}

/** The workout may have been deleted, or merged into another one, while its email waited. */
async function getGoneWorkoutReason(templateKey: string, eventKey: string) {
  const prefix = WORKOUT_EMAIL_EVENTS[templateKey]
  if (!prefix || !eventKey?.startsWith(prefix)) return null
  const workout = await prisma.workout.findUnique({
    where: { id: eventKey.slice(eventKey.lastIndexOf('_') + 1) },
    select: { isDuplicate: true }
  })
  if (!workout) return 'Workout was deleted'
  // A new threshold stays one when its recording is merged.
  return workout.isDuplicate && templateKey !== 'ThresholdUpdateDetected'
    ? 'Workout was merged into another one'
    : null
}

/** A corrected recording may have taken back or changed the value while its email waited. */
async function getWithdrawnThresholdReason(templateKey: string, eventKey: string, props: unknown) {
  if (templateKey !== 'ThresholdUpdateDetected') return null
  const sent = (props ?? {}) as Record<string, unknown>
  // Emails queued without a recommendation name nothing to compare with
  const id = String(sent.recommendationUrl ?? '').split('/recommendations/')[1]
  const [, metric, workoutId] = /^THRESHOLD_UPDATE_(.+)_([^_]+)$/.exec(eventKey ?? '') ?? []
  if (!id || !metric) return null
  const recommendation = await prisma.recommendation.findUnique({
    where: { id },
    select: { status: true, metric: true, history: true }
  })
  const history = (recommendation?.history ?? {}) as { workoutId?: unknown; newValue?: unknown }
  // A pace is shown as text, so older emails tell only its recommendation
  const value = sent.thresholdValue ?? (typeof sent.newValue === 'number' ? sent.newValue : null)
  const isCurrent =
    (recommendation?.status === 'ACTIVE' || recommendation?.status === 'COMPLETED') &&
    recommendation.metric === metric &&
    (value === null || history.newValue === value)
  const reason = 'Threshold detection was withdrawn or changed'
  if (!isCurrent) return reason
  if (history.workoutId === workoutId) return null
  // A merge moves the recommendation to the copy that stays visible.
  const workout = await prisma.workout.findUnique({
    where: { id: workoutId },
    select: { isDuplicate: true, duplicateOf: true }
  })
  return workout?.isDuplicate && workout.duplicateOf === history.workoutId ? null : reason
}

/** A daily recommendation may have been replaced, or turned misleading, while its email waited. */
async function findCurrentAdvice(
  user: Parameters<typeof findAdviceToSend>[0] | null,
  templateKey: string,
  eventKey: string
) {
  if (templateKey !== 'DailyRecommendation' || !user) return null
  // Loaded late: it reads much of the app, which no other email needs.
  const { findAdviceToSend } = await import('../daily-recommendation-delivery')
  return findAdviceToSend(user, eventKey)
}

/**
 * Resend error codes that indicate a permanent, non-retryable failure
 * (bad input, auth/config problems, malformed request). Retrying these would
 * just fail again in the same way, wasting Trigger.dev attempts.
 * See https://resend.com/docs/api-reference/errors
 */
const NON_RETRYABLE_RESEND_ERROR_CODES = new Set<string>([
  'validation_error',
  'invalid_from_address',
  'invalid_access',
  'invalid_parameter',
  'invalid_region',
  'missing_required_field',
  'missing_api_key',
  'restricted_api_key',
  'invalid_api_key',
  'invalid_idempotency_key',
  'invalid_idempotent_request',
  'not_found',
  'method_not_allowed',
  'security_error'
])

/**
 * Thrown when Resend rejects a send. Carries enough information to decide
 * whether the failure is worth retrying (transient: network blips, rate
 * limits, provider 5xx) or not (permanent: invalid recipient, malformed
 * content, bad config).
 */
export class EmailDispatchError extends Error {
  readonly retryable: boolean
  readonly code?: string
  readonly statusCode?: number | null

  constructor(
    message: string,
    options: { retryable: boolean; code?: string; statusCode?: number | null }
  ) {
    super(message)
    this.name = 'EmailDispatchError'
    this.retryable = options.retryable
    this.code = options.code
    this.statusCode = options.statusCode
  }
}

function classifyResendError(error: {
  message: string
  statusCode?: number | null
  name?: string
}): EmailDispatchError {
  const code = error.name
  const statusCode = typeof error.statusCode === 'number' ? error.statusCode : null
  const nonRetryableByCode = code ? NON_RETRYABLE_RESEND_ERROR_CODES.has(code) : false
  // 4xx (excluding 429 rate limiting) is a permanent client error; 5xx and
  // 429 are transient and worth retrying.
  const nonRetryableByStatus =
    statusCode !== null && statusCode >= 400 && statusCode < 500 && statusCode !== 429
  return new EmailDispatchError(error.message, {
    retryable: !nonRetryableByCode && !nonRetryableByStatus,
    code,
    statusCode
  })
}

/** True when an EmailDelivery with the same idempotency key exists already. */
export function isEmailDeliveryIdempotencyKeyConflict(dbError: any): boolean {
  return isUniqueConflict(dbError, 'EmailDelivery_idempotencyKey_key', ['idempotencyKey'])
}

/** Network errors, rate limits and provider faults are worth another try, a rejected email is not. */
function isRetryableDispatchError(error: unknown) {
  return error instanceof EmailDispatchError ? error.retryable : true
}

/**
 * Why optional mail may no longer go to this delivery's recipient, or null. Consent can change while
 * a delivery waits, so this applies the `runSendEmail` rules again to the stored destination.
 */
async function getOptOutReason(delivery: EmailDelivery) {
  if (delivery.audience === 'TRANSACTIONAL') return null

  const user = await prisma.user.findUnique({
    where: delivery.userId ? { id: delivery.userId } : { email: delivery.toEmail },
    include: { emailPreferences: true }
  })
  if (user?.deactivatedAt) return 'Recipient account is deactivated'
  if (user && user.emailStatus !== 'VALID') return 'Recipient email status is not valid'

  const preference = user?.emailPreferences.find((p) => p.channel === 'EMAIL')
  if (preference?.globalUnsubscribe) return 'Recipient globally unsubscribed'

  const key = getEmailTemplateDefinition(delivery.templateKey)?.preferenceKey
  if (key && preference && !(preference as any)[key]) {
    return 'Recipient disabled this email preference'
  }

  if (delivery.templateKey === 'TrialEndingSoon') {
    const metadata = delivery.metadata as { trialEndInstant?: string } | null
    if (!user || !isTrialActive(user)) return 'Trial is no longer active'
    if (metadata?.trialEndInstant && metadata.trialEndInstant !== user.trialEndsAt?.toISOString())
      return 'Trial end date changed'
  }

  if (delivery.templateKey === 'DailyRecommendation') {
    const today = getUserLocalDate(user?.timezone || 'UTC')
    const metadata = delivery.metadata as { localDay?: string } | null
    // Deliveries queued by v0.5.34 and earlier have no day.
    if (metadata?.localDay && metadata.localDay !== formatDateUTC(today, 'yyyy-MM-dd'))
      return 'Daily recommendation expired'
    if (!preference?.dailyCoachDays.includes(formatDateUTC(today, 'EEEE').toUpperCase()))
      return 'Daily coaching disabled for this weekday'
  }

  const suppression = await prisma.emailSuppression.findFirst({
    where: { email: delivery.toEmail, active: true }
  })
  if (suppression) return 'Destination email is suppressed'

  const goneWorkout = await getGoneWorkoutReason(delivery.templateKey, delivery.eventKey)
  if (goneWorkout) return goneWorkout

  const withdrawn = await getWithdrawnThresholdReason(
    delivery.templateKey,
    delivery.eventKey,
    delivery.metadata
  )
  if (withdrawn) return withdrawn

  const advice = await findCurrentAdvice(user, delivery.templateKey, delivery.eventKey)
  if (advice?.withheld) return advice.withheld
  return advice && advice.eventKey !== delivery.eventKey
    ? 'Daily recommendation was replaced'
    : null
}

/** Lets mail apps show their own unsubscribe button (RFC 8058) on mail that is optional. */
function unsubscribeHeaders(delivery: EmailDelivery): Record<string, string> | undefined {
  if (delivery.audience === 'TRANSACTIONAL') return
  const { unsubscribeUrl } = (delivery.metadata ?? {}) as { unsubscribeUrl?: unknown }
  if (typeof unsubscribeUrl !== 'string' || !unsubscribeUrl.includes('/unsubscribe?token=')) return
  return {
    'List-Unsubscribe': `<${unsubscribeUrl.replace('/unsubscribe?', '/api/auth/unsubscribe?')}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'
  }
}

/**
 * Sends a delivery with a body that the caller has claimed (`SENDING`) and stores the result. With
 * `keepRetryable` a failure that may pass leaves it `SENDING`, for the next recovery to pick up.
 */
async function sendClaimedDelivery(
  resend: NonNullable<ReturnType<typeof getResend>>,
  delivery: EmailDelivery,
  { keepRetryable = false, neverSent = false } = {}
) {
  try {
    const optOutReason = await getOptOutReason(delivery)
    if (optOutReason) {
      return await prisma.emailDelivery.update({
        where: { id: delivery.id },
        data: {
          status: 'SUPPRESSED',
          errorCode: null,
          errorMessage: optOutReason,
          // Nothing went out, so the day stays open for current advice.
          ...(neverSent &&
            delivery.templateKey === 'DailyRecommendation' && { idempotencyKey: null })
        }
      })
    }

    const from =
      delivery.fromEmail || process.env.MAIL_FROM_ADDRESS || 'Coach Watts <onboarding@resend.dev>'

    const response = await resend.emails.send(
      {
        from,
        to: delivery.toEmail,
        subject: delivery.subject,
        html: delivery.htmlBody!,
        text: delivery.textBody || undefined,
        replyTo: delivery.replyToEmail || undefined,
        headers: unsubscribeHeaders(delivery)
      },
      // Keyed by our own delivery id: if this exact dispatch attempt is
      // retried (e.g. the response was lost after Resend already accepted
      // the email), Resend will not send a second copy.
      { idempotencyKey: delivery.id }
    )

    if (response.error) {
      throw classifyResendError(response.error)
    }

    // 2. Success
    return await prisma.emailDelivery.update({
      where: { id: delivery.id },
      data: {
        status: 'SENT',
        providerMessageId: response.data?.id,
        sentAt: new Date(),
        errorCode: null,
        errorMessage: null
      }
    })
  } catch (error: any) {
    console.error(`[EmailDeliveryService] Dispatch failed for ${delivery.id}:`, error)

    // 3. Mark as FAILED
    await prisma.emailDelivery.update({
      where: { id: delivery.id },
      data: {
        ...(keepRetryable && isRetryableDispatchError(error) ? {} : { status: 'FAILED' as const }),
        errorMessage: error.message
      }
    })

    throw error
  }
}

export const EmailDeliveryService = {
  /**
   * Dispatches a queued or failed email delivery record via Resend.
   * Handles status updates (SENDING -> SENT/FAILED) and locking.
   */
  async dispatch(deliveryId: string) {
    const delivery = await prisma.emailDelivery.findUnique({
      where: { id: deliveryId }
    })

    if (!delivery) {
      throw new Error('Email delivery not found')
    }

    if (delivery.status !== 'QUEUED' && delivery.status !== 'FAILED') {
      throw new EmailNotSendableError(
        `Email is not in a sendable state (status: ${delivery.status})`
      )
    }

    if (!delivery.htmlBody) {
      throw new Error('Email HTML body is missing. Cannot send.')
    }

    const resend = getResend()
    if (!resend) {
      throw new Error('Resend is not configured (RESEND_API_KEY missing)')
    }

    // 1. Lock and set to SENDING
    const lockResult = await prisma.emailDelivery.updateMany({
      where: {
        id: deliveryId,
        status: {
          in: ['QUEUED', 'FAILED']
        }
      },
      data: {
        status: 'SENDING',
        errorMessage: null
      }
    })

    if (lockResult.count === 0) {
      throw new EmailNotSendableError('Email is already being sent or state changed')
    }

    return await sendClaimedDelivery(resend, delivery, {
      neverSent: delivery.status === 'QUEUED'
    })
  },

  /**
   * Finishes deliveries whose worker died between claiming them and storing the result. Resend may
   * already have accepted them, so they are sent again only while it still deduplicates their key.
   */
  async recoverStaleDeliveries() {
    const now = Date.now()
    const staleBefore = new Date(now - STALE_SENDING_MS)
    const expiredBefore = new Date(now - STALE_SENDING_RETRY_MAX_AGE_MS)
    const stale = { status: 'SENDING' as const, updatedAt: { lte: staleBefore } }

    const { count: expired } = await prisma.emailDelivery.updateMany({
      where: { ...stale, createdAt: { lte: expiredBefore } },
      data: {
        status: 'FAILED',
        errorCode: STALE_SENDING_EXPIRED,
        errorMessage:
          'Sending was interrupted and it is unknown whether the email went out. It is too old to be sent again automatically.'
      }
    })

    const deliveries = await prisma.emailDelivery.findMany({
      where: { ...stale, createdAt: { gt: expiredBefore }, htmlBody: { not: null } },
      orderBy: { createdAt: 'asc' },
      take: STALE_RECOVERY_BATCH_SIZE
    })
    let sent = 0
    let failed = 0
    if (deliveries.length > 0) {
      const resend = getResend()
      if (!resend) {
        throw new Error('Resend is not configured (RESEND_API_KEY missing)')
      }

      for (const [index, delivery] of deliveries.entries()) {
        if (index > 0) {
          await new Promise((resolve) => setTimeout(resolve, STALE_RECOVERY_SEND_INTERVAL_MS))
        }

        // The new `updatedAt` makes a concurrent recovery miss the row. Its age is checked again
        // because earlier sends in this loop take time.
        const claim = await prisma.emailDelivery.updateMany({
          where: {
            id: delivery.id,
            ...stale,
            createdAt: { gt: new Date(Date.now() - STALE_SENDING_RETRY_MAX_AGE_MS) }
          },
          data: { status: 'SENDING', updatedAt: new Date(), errorMessage: null }
        })
        if (claim.count === 0) continue

        try {
          const result = await sendClaimedDelivery(resend, delivery, { keepRetryable: true })
          if (result.status === 'SENT') sent++
        } catch {
          // Logged and stored on the row.
          failed++
        }
      }
    }

    return { expired, sent, failed }
  },

  async runSendEmail(
    payload: {
      userId?: string
      toEmail?: string
      templateKey: string
      eventKey: string
      audience: EmailAudience
      subject: string
      props?: Record<string, any>
      idempotencyKey?: string
    },
    options?: { runId?: string }
  ) {
    const { userId, toEmail, templateKey, audience, idempotencyKey } = payload
    let { eventKey, subject, props = {} } = payload

    // When the caller doesn't supply its own dedup key, fall back to one
    // scoped to this specific trigger run. That keeps every retry of the
    // same run converging on the same EmailDelivery row (safe to resume /
    // safe to skip if already sent) without accidentally deduping two
    // distinct, legitimately-repeated business events (e.g. a user
    // resubscribing later) that happen to share the same eventKey.
    const dedupeKey =
      idempotencyKey || (options?.runId ? `trigger-run:${options.runId}` : undefined)

    const template = getEmailTemplateDefinition(templateKey)

    if (template && template.audience !== audience) {
      return
    }

    const user = userId
      ? await prisma.user.findUnique({
          where: { id: userId },
          include: { emailPreferences: true }
        })
      : toEmail
        ? await prisma.user.findUnique({
            where: { email: toEmail },
            include: { emailPreferences: true }
          })
        : null

    const recipientEmail = toEmail || user?.email
    if (!recipientEmail) return

    if (user?.deactivatedAt && audience !== 'TRANSACTIONAL') return
    if (user && user.emailStatus !== 'VALID' && audience !== 'TRANSACTIONAL') return

    if (user) {
      const preference = user.emailPreferences.find((p) => p.channel === 'EMAIL')
      const globalUnsub = Boolean(preference?.globalUnsubscribe)
      if (globalUnsub && audience !== 'TRANSACTIONAL') return

      if (template?.preferenceKey && audience !== 'TRANSACTIONAL') {
        const isEnabled = preference ? Boolean((preference as any)[template.preferenceKey]) : true
        if (!isEnabled) return
      }
    }

    const isSuppressed = await prisma.emailSuppression.findFirst({
      where: { email: recipientEmail, active: true }
    })

    if (isSuppressed && audience !== 'TRANSACTIONAL') return

    if (await getGoneWorkoutReason(templateKey, eventKey)) return
    if (await getWithdrawnThresholdReason(templateKey, eventKey, props)) return

    // Before the delivery is stored, so that nothing uses up the day's key when nothing is sent.
    const advice = await findCurrentAdvice(user, templateKey, eventKey)
    if (advice?.withheld) return
    if (advice && advice.eventKey !== eventKey) {
      eventKey = advice.eventKey!
      subject = `Today's training: ${advice.decision}`
      props = { ...props, recommendation: advice.decision, reasoning: advice.reasoning }
    }

    const baseUrl = process.env.NUXT_PUBLIC_SITE_URL || 'https://coachwatts.com'
    const unsubToken = user ? generateUnsubscribeToken(user.id) : ''
    const unsubscribeUrl = unsubToken
      ? `${baseUrl}/unsubscribe?token=${unsubToken}`
      : `${baseUrl}/profile/settings?tab=communication`
    const userLang =
      templateKey === 'DailyRecommendation'
        ? dailyRecommendationLocale(user)
        : user?.uiLanguage || 'en'
    const localized = localizedEmailProps(templateKey, userLang, props, user?.timezone || 'UTC')
    const finalSubject = resolveEmailSubject(templateKey, userLang, subject, {
      ...props,
      ...localized
    })

    let utmQuery = ''
    if (template) {
      const params = new URLSearchParams({
        utm_source: 'coachwatts_email',
        utm_medium: template.utmMedium,
        utm_campaign: template.utmCampaign
      })
      utmQuery = `?${params.toString()}`
    }

    const finalProps: Record<string, any> = {
      siteUrl: baseUrl,
      logoUrl: `${baseUrl}/media/email-logo.png`,
      lang: userLang,
      ...props,
      ...(templateKey === 'DailyRecommendation' ? dailyEmailProps(userLang, props) : localized),
      unsubscribeUrl,
      utmQuery
    }

    if (template) {
      const missingProps = template.requiredProps.filter((key: string) => finalProps[key] == null)
      if (missingProps.length > 0) return
    }

    const renderUrl = `${baseUrl}/api/internal/render-email`
    const internalApiToken = getInternalApiToken()
    if (!internalApiToken) {
      throw new Error(
        'INTERNAL_API_TOKEN is not configured on this service, so ' +
          `${renderUrl} cannot be called. Set INTERNAL_API_TOKEN to the same value ` +
          'on the web service and the worker service of this deployment.'
      )
    }

    const response = await fetch(renderUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-api-token': internalApiToken
      },
      body: JSON.stringify({ templateKey, props: finalProps })
    })

    if (!response.ok) {
      const errorText = await response.text()

      if (response.status === 401) {
        // CW-290: a 401 here is always an environment fault between two
        // services of the same app, never a logic bug. Name the specific fault
        // so the error says which service to fix. Nothing derived from the
        // token value goes into this message — it propagates into every log
        // sink that logs an email failure.
        const reason = parseInternalAuthFailureReason(errorText)
        const explanation = reason
          ? describeInternalAuthFailure(reason)
          : "the web service rejected this service's x-internal-api-token"

        throw new Error(
          `Render API rejected the internal API token (401 from ${renderUrl}): ${explanation}. ` +
            'INTERNAL_API_TOKEN must be set, and identical, on both the web service and the ' +
            'worker service of this deployment.'
        )
      }

      throw new Error(`Render API failed (${response.status}): ${errorText}`)
    }

    const result = (await response.json()) as any
    const htmlBody: string = result.html
    const textBody: string = result.text

    let delivery
    try {
      const reserve = async (tx: Prisma.TransactionClient) => {
        if (user && template?.cooldownHours && template.cooldownHours > 0) {
          const lockKey = `email-cooldown:${user.id}:${template.throttleGroup || templateKey}`
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`
          const throttleKeys = Object.values(EMAIL_TEMPLATE_REGISTRY)
            .filter(
              (entry) => entry.throttleGroup && entry.throttleGroup === template.throttleGroup
            )
            .map((entry) => entry.templateKey)
          const throttleTemplateKeys = throttleKeys.length > 0 ? throttleKeys : [templateKey]
          const lookbackFrom = new Date(Date.now() - template.cooldownHours * 60 * 60 * 1000)
          const activeStatuses: EmailDeliveryStatus[] = [
            'QUEUED',
            'SENDING',
            'SENT',
            'DELIVERED',
            'OPENED',
            'CLICKED'
          ]

          const recentDelivery = await tx.emailDelivery.findFirst({
            where: {
              userId: user.id,
              templateKey: { in: throttleTemplateKeys },
              createdAt: { gte: lookbackFrom },
              status: { in: activeStatuses },
              // This attempt's own row (left by a failed earlier try) is not a recent email: the
              // duplicate handling below resumes or skips it. `not` alone would drop null keys.
              ...(dedupeKey && {
                OR: [{ idempotencyKey: null }, { idempotencyKey: { not: dedupeKey } }]
              })
            },
            orderBy: { createdAt: 'desc' }
          })

          if (recentDelivery) return
        }
        return tx.emailDelivery.create({
          data: {
            userId: user?.id || null,
            toEmail: recipientEmail,
            templateKey,
            eventKey,
            audience,
            subject: finalSubject,
            fromEmail: template?.fromEmail,
            replyToEmail: template?.replyToEmail,
            htmlBody,
            textBody,
            status: 'QUEUED',
            idempotencyKey: dedupeKey,
            metadata: finalProps as any
          }
        })
      }
      delivery =
        user && template?.cooldownHours ? await prisma.$transaction(reserve) : await reserve(prisma)
      if (!delivery) return
    } catch (dbError: any) {
      if (isEmailDeliveryIdempotencyKeyConflict(dbError)) {
        const existing = dedupeKey
          ? await prisma.emailDelivery.findUnique({ where: { idempotencyKey: dedupeKey } })
          : null

        if (!existing) {
          // Unexpected: the unique constraint fired but we can't find the
          // row it collided with. Don't silently claim success here.
          throw dbError
        }

        if (ALREADY_DISPATCHED_STATUSES.includes(existing.status)) {
          // A previous attempt already got this email out (or further along
          // the lifecycle). Resending now would create a duplicate, so this
          // really is a no-op duplicate.
          return {
            success: true,
            deliveryId: existing.id,
            skipped: true,
            reason: 'Duplicate',
            status: existing.status
          }
        }

        if (existing.errorCode === STALE_SENDING_EXPIRED) {
          // It may have gone out already; only an admin may send it again.
          return {
            success: false,
            deliveryId: existing.id,
            skipped: true,
            reason: STALE_SENDING_EXPIRED,
            status: existing.status
          }
        }

        // The earlier attempt for this run never actually succeeded
        // (QUEUED/SENDING/FAILED) - resume dispatch against that same row
        // instead of silently reporting success.
        delivery = existing
      } else {
        throw dbError
      }
    }

    const disableEmails = process.env.DISABLE_EMAILS === 'true'
    if (disableEmails) {
      return { success: true, deliveryId: delivery.id, status: 'QUEUED' }
    }

    try {
      const sent = await EmailDeliveryService.dispatch(delivery.id)
      return { success: true, deliveryId: sent.id, status: sent.status }
    } catch (dispatchError: any) {
      if (!isRetryableDispatchError(dispatchError)) {
        // Permanent failure (invalid recipient, malformed content, bad
        // config) - retrying would just fail the same way again, so report
        // it without throwing (no Trigger.dev retry).
        return { success: false, deliveryId: delivery.id, error: dispatchError.message }
      }

      // Transient failure (network blip, rate limit, provider 5xx) - propagate
      // so Trigger.dev's retry (maxAttempts: 3 in trigger/send-email.ts) kicks
      // in instead of the failure being silently swallowed.
      throw dispatchError
    }
  }
}

registerTaskHandler('send-email', (payload, context) =>
  EmailDeliveryService.runSendEmail(payload, { runId: context?.runId })
)
