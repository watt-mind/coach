import { z } from 'zod/v3'
import { requireAuth } from '../../../utils/auth-guard'
import { rejectCredentialsForOthers } from '../../../utils/acting-as-athlete'
import { sendCoachAthleteInviteEmail } from '../../../utils/coach-athlete-invite-email'

const createInviteSchema = z.object({
  email: z.preprocess((val) => (val === '' ? undefined : val), z.string().trim().email().optional())
})

const UNDELIVERED_STATUSES = ['BOUNCED', 'SUPPRESSED']

defineRouteMeta({
  openAPI: {
    tags: ['Coaching'],
    summary: 'Create athlete invite',
    description:
      'Creates a coach-generated athlete invite. If an email is provided, the join link is emailed to the athlete; otherwise a shareable public invite link is created.',
    responses: {
      201: { description: 'Created' },
      401: { description: 'Unauthorized' },
      403: { description: 'Not available while acting as an athlete' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['coaching:write'])
  if (event.context.session?.user?.isCoaching) {
    throw createError({
      statusCode: 403,
      message: 'Athlete invites cannot be created while acting as an athlete'
    })
  }
  rejectCredentialsForOthers(event.context.session)
  const body = createInviteSchema.safeParse(await readBody(event))
  if (!body.success) {
    throw createError({ statusCode: 400, message: 'Enter a valid email address' })
  }
  const invite = await coachingRepository
    .createAthleteInviteForCoach(user.id, body.data.email)
    .catch((error: any) => {
      // The coach's own mistakes, which would otherwise read as a server error
      const refused = [
        'You cannot invite your own email address',
        'This athlete is already connected to you'
      ].includes(error?.message)
      if (refused) throw createError({ statusCode: 400, message: error.message })
      throw error
    })

  if (!invite || !invite.id || !invite.code) {
    throw createError({
      statusCode: 500,
      message: 'Failed to create invitation'
    })
  }

  const baseUrl = process.env.NUXT_PUBLIC_SITE_URL || 'https://coachwatts.com'
  const joinUrl = `${baseUrl}/join/${invite.code}`

  if (invite.email) {
    try {
      const delivery = await sendCoachAthleteInviteEmail({
        to: invite.email,
        coachName: invite.coach.name || invite.coach.email,
        joinUrl,
        code: invite.code
      })

      // No result means the send was skipped. A duplicate reports the earlier delivery's status.
      if (!delivery?.success || UNDELIVERED_STATUSES.includes(delivery.status ?? '')) {
        throw new Error('Failed to send invitation email')
      }
    } catch (error: any) {
      await coachingRepository.revokeAthleteInviteForCoach(user.id, invite.id)
      throw createError({
        statusCode: 500,
        message: error.message || 'Failed to send invitation email'
      })
    }
  }

  setResponseStatus(event, 201)
  return invite
})
