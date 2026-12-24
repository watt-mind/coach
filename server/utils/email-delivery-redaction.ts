import { Prisma } from '@prisma/client'

/**
 * `EmailDelivery` data that can describe a person. The provider message id, status, error code,
 * times and idempotency key stay: late delivery reports and duplicate checks need them.
 */
export const REDACTED_EMAIL_DELIVERY = {
  toEmail: '',
  subject: '',
  htmlBody: null,
  textBody: null,
  fromEmail: null,
  replyToEmail: null,
  metadata: Prisma.DbNull,
  errorMessage: null
} satisfies Prisma.EmailDeliveryUncheckedUpdateManyInput

/** Idempotency keys that spell out an address or a workout. They cannot be kept. */
export const PERSONAL_EMAIL_IDEMPOTENCY_KEY: Prisma.EmailDeliveryWhereInput = {
  OR: ['team-invite:', 'coach-invite:', 'workout-received:'].map((prefix) => ({
    idempotencyKey: { startsWith: prefix }
  }))
}

/** Sent to addresses without an account, so such a row may never have belonged to one. */
export const INVITE_TEMPLATE_KEYS = ['TeamInvite', 'CoachInvite']
