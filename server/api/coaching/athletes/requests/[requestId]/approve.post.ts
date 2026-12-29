import { userRepository } from '../../../../../utils/repositories/userRepository'
import { coachingRequestNotice } from '../../../../../utils/coach-notices'
import { requireAuth } from '../../../../../utils/auth-guard'
import { rejectCredentialsForOthers } from '../../../../../utils/acting-as-athlete'
import { createUserNotification } from '../../../../../utils/notifications'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['coaching:write'])
  if (event.context.session?.user?.isCoaching) {
    throw createError({
      statusCode: 403,
      message: 'Coaching requests cannot be approved while acting as an athlete'
    })
  }
  rejectCredentialsForOthers(event.context.session)
  const requestId = getRouterParam(event, 'requestId')

  if (!requestId) {
    throw createError({ statusCode: 400, message: 'Request id is required.' })
  }

  try {
    const result = await coachingRepository.approveCoachingRequest(user.id, requestId)

    try {
      await createUserNotification(result.request.athleteId, {
        ...coachingRequestNotice(
          await userRepository.getUiLanguage(result.request.athleteId),
          'approved',
          user.name
        ),
        icon: 'i-ph-check-circle-bold',
        link: '/coaching/team'
      })
    } catch (notifyError) {
      console.error('[ApproveCoachingRequest] Failed to notify athlete:', notifyError)
    }

    return result
  } catch (error: any) {
    throw createError({
      statusCode: error?.message === 'Request not found' ? 404 : 400,
      message: error?.message || 'Could not approve coaching request.'
    })
  }
})
