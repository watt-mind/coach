import type { EmailDeliveryStatus } from '@prisma/client'
import { prisma } from '../db'
import { DeliveryNotYetRecordedError } from '../integration-errors'

/**
 * Maps Resend webhook event types to internal EmailDeliveryStatus
 */
function mapStatus(type: string): EmailDeliveryStatus | null {
  switch (type) {
    case 'email.sent':
      return 'SENT'
    case 'email.delivered':
      return 'DELIVERED'
    case 'email.opened':
      return 'OPENED'
    case 'email.clicked':
      return 'CLICKED'
    case 'email.bounced':
      return 'BOUNCED'
    case 'email.complained':
      return 'COMPLAINED'
    default:
      return null
  }
}

const BEFORE_SENT: EmailDeliveryStatus[] = ['QUEUED', 'SENDING', 'FAILED']

/**
 * The statuses each event may replace. Resend does not deliver events in order, so an event
 * only moves a delivery forward, and success never replaces a bounce or complaint.
 */
const REPLACEABLE_STATUSES: Partial<Record<EmailDeliveryStatus, EmailDeliveryStatus[]>> = {
  SENT: BEFORE_SENT,
  DELIVERED: [...BEFORE_SENT, 'SENT'],
  OPENED: [...BEFORE_SENT, 'SENT', 'DELIVERED'],
  CLICKED: [...BEFORE_SENT, 'SENT', 'DELIVERED', 'OPENED'],
  BOUNCED: [...BEFORE_SENT, 'SENT', 'DELIVERED', 'OPENED', 'CLICKED'],
  COMPLAINED: [...BEFORE_SENT, 'SENT', 'DELIVERED', 'OPENED', 'CLICKED', 'BOUNCED']
}

/** How long a delivery without a message id may still turn out to be the email of an event. */
const UNRECORDED_SEND_MAX_AGE_MS = 24 * 60 * 60 * 1000

/**
 * The delivery of a Resend email. Resend also reports emails that have no delivery, such as support
 * and contact form messages. For those this returns null. While a send to the same recipient has not
 * stored its message id yet, the event may belong to it, so this throws and the task is retried.
 */
async function findDelivery(emailId: string, to: unknown) {
  const findByMessageId = () =>
    prisma.emailDelivery.findUnique({ where: { providerMessageId: emailId } })

  const delivery = await findByMessageId()
  if (delivery) return delivery

  const recipients = [to].flat().filter((email): email is string => typeof email === 'string')
  const unrecorded =
    recipients.length === 0 ||
    (await prisma.emailDelivery.findFirst({
      where: {
        providerMessageId: null,
        status: { in: BEFORE_SENT },
        toEmail: { in: recipients, mode: 'insensitive' },
        updatedAt: { gte: new Date(Date.now() - UNRECORDED_SEND_MAX_AGE_MS) }
      },
      select: { id: true }
    }))
  if (unrecorded) throw new DeliveryNotYetRecordedError(emailId)

  // The id may have been stored between the two queries.
  return await findByMessageId()
}

export const ResendService = {
  /**
   * Process a Resend webhook event from the background worker.
   */
  async processWebhookEvent(type: string, data: any, createdAt: string) {
    const emailId = data?.email_id

    if (!emailId) {
      console.warn('Webhook payload missing email_id', { type, fields: Object.keys(data ?? {}) })
      return { handled: false, message: 'Missing email_id' }
    }

    const status = mapStatus(type)

    if (!status) {
      console.log(`Unhandled webhook type: ${type}`)
      return { handled: false, message: `Unhandled type: ${type}` }
    }

    const delivery = await findDelivery(emailId, data.to)

    if (!delivery) {
      return { handled: false, message: 'Email has no delivery record' }
    }

    const updateData: any = {}
    const timestamp = new Date(createdAt)

    // Deliveries of deleted accounts no longer store the address, but the event names it.
    const recipient: string | undefined = delivery.toEmail || [data.to].flat()[0]

    // Helper to update user status
    const updateUserStatus = async (email: string, eventStatus: string, error?: string) => {
      await prisma.user.updateMany({
        where: { email },
        data: {
          emailStatus: eventStatus,
          emailError: error || null
        }
      })
    }

    // Extract bounce/complaint message if available
    const errorMessage =
      data?.bounce?.message || data?.complaint?.feedback_type || data?.failed?.message

    switch (status) {
      case 'SENT':
        updateData.sentAt = timestamp
        break
      case 'DELIVERED':
        updateData.deliveredAt = timestamp
        break
      case 'OPENED':
        updateData.openedAt = timestamp
        break
      case 'CLICKED':
        updateData.clickedAt = timestamp
        break
      case 'BOUNCED':
        updateData.bouncedAt = timestamp
        if (!recipient) break
        // Also add to suppression list
        await prisma.emailSuppression.upsert({
          where: {
            email_reason_active: {
              email: recipient,
              reason: 'BOUNCE',
              active: true
            }
          },
          update: { updatedAt: new Date() },
          create: {
            email: recipient,
            reason: 'BOUNCE',
            source: 'webhook'
          }
        })
        // Mark user profile
        await updateUserStatus(recipient, 'BOUNCED', errorMessage)
        break
      case 'COMPLAINED':
        updateData.complainedAt = timestamp
        if (!recipient) break
        // Also add to suppression list
        await prisma.emailSuppression.upsert({
          where: {
            email_reason_active: {
              email: recipient,
              reason: 'COMPLAINT',
              active: true
            }
          },
          update: { updatedAt: new Date() },
          create: {
            email: recipient,
            reason: 'COMPLAINT',
            source: 'webhook'
          }
        })
        // Mark user profile
        await updateUserStatus(recipient, 'COMPLAINT', errorMessage)
        break
    }

    // The time of the event is kept even when the delivery is already further along.
    await prisma.emailDelivery.update({
      where: { id: delivery.id },
      data: updateData
    })
    // One conditional write, so that events processed at the same time cannot overtake it.
    await prisma.emailDelivery.updateMany({
      where: { id: delivery.id, status: { in: REPLACEABLE_STATUSES[status] } },
      data: { status }
    })

    return { handled: true, message: `Updated email delivery ${delivery.id} to status ${status}` }
  }
}
