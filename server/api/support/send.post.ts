import { z } from 'zod/v3'
import { getServerSession } from '../../utils/session'
import { sendEmail } from '../../utils/email'
import { prisma } from '../../utils/db'
import { escapeHtml } from '../../utils/html'
import { checkRateLimit, getRateLimitKeyFromEvent } from '../../utils/rate-limit'

const SUPPORT_RATE_LIMIT = {
  windowMs: 15 * 60 * 1000,
  maxAttempts: 5,
  minIntervalMs: 30 * 1000
}

const supportPayloadSchema = z.object({
  subject: z.string().trim().min(1).max(200),
  message: z.string().trim().min(1).max(5000),
  email: z
    .string()
    .trim()
    .max(254)
    .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Valid email address is required'),
  name: z.string().trim().max(120).optional().nullable()
})

function getSupportClientIp(event: any): string {
  const forwarded =
    typeof getHeader === 'function' && event?.node?.req
      ? getHeader(event, 'x-forwarded-for')
      : event?.headers?.['x-forwarded-for']
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0]?.trim() || 'unknown'
  }
  if (typeof getRequestIP === 'function' && event?.node?.req) {
    return getRequestIP(event, { xForwardedFor: true }) || 'unknown'
  }
  return getRateLimitKeyFromEvent(event || {})
}

export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const session = await getServerSession(event)

  const rawSubject = typeof body?.subject === 'string' ? body.subject.trim() : ''
  const rawMessage = typeof body?.message === 'string' ? body.message.trim() : ''

  if (!rawSubject || !rawMessage) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Subject and message are required'
    })
  }

  // Identify user or guest
  const userId = session?.user?.id
  const rawEmail = session?.user?.email || (typeof body?.email === 'string' ? body.email : '')
  const rawName = session?.user?.name || (typeof body?.name === 'string' ? body.name : undefined)

  if (!rawEmail?.trim()) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Email is required (log in or provide email)'
    })
  }

  const parsed = supportPayloadSchema.safeParse({
    subject: rawSubject,
    message: rawMessage,
    email: rawEmail,
    name: rawName
  })

  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      statusMessage: parsed.error.issues[0]?.message || 'Invalid support request'
    })
  }

  const { subject, message, email: userEmail, name: userName } = parsed.data

  const rateLimitKey = userId ? `user:${userId}` : `ip:${getSupportClientIp(event)}`
  const rateLimit = checkRateLimit('support-send', rateLimitKey, SUPPORT_RATE_LIMIT)
  if (!rateLimit.allowed) {
    throw createError({
      statusCode: 429,
      statusMessage: 'Too many support messages sent recently. Please try again later.'
    })
  }

  // 1. Save to database
  const supportMessage = await prisma.supportMessage.create({
    data: {
      userId: userId || null,
      email: userEmail,
      name: userName,
      subject,
      message,
      status: 'OPEN'
    }
  })

  // 2. Send Email
  const supportEmail = process.env.SUPPORT_EMAIL
  if (!supportEmail) {
    console.error('SUPPORT_EMAIL is not defined')
    throw createError({
      statusCode: 500,
      statusMessage: 'Support email configuration error'
    })
  }

  const htmlContent = `
    <h2>New Support Message</h2>
    <p><strong>From:</strong> ${escapeHtml(userName)} (${escapeHtml(userEmail)})</p>
    <p><strong>User ID:</strong> ${escapeHtml(userId || 'Guest')}</p>
    <p><strong>Subject:</strong> ${escapeHtml(subject)}</p>
    <hr />
    <h3>Message:</h3>
    <div style="white-space: pre-wrap;">${escapeHtml(message)}</div>
  `

  let emailResponse
  try {
    emailResponse = await sendEmail({
      to: supportEmail,
      subject: `Support: ${subject}`,
      html: htmlContent
    })
  } catch (error: any) {
    console.error('Failed to send support email', error)
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to send support email'
    })
  }

  // 3. Update database with email ID
  if (emailResponse?.data?.id) {
    await prisma.supportMessage.update({
      where: { id: supportMessage.id },
      data: {
        autotaskTicketId: emailResponse.data.id,
        autotaskTicketNumber: 'RESEND'
      }
    })
  }

  return {
    success: true,
    messageId: supportMessage.id
  }
})
