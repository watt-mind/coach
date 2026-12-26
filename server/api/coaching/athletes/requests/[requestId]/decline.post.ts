import { userRepository } from '../../../../../utils/repositories/userRepository'
import { coachingRequestNotice } from '../../../../../utils/coach-notices'
import { requireAuth } from '../../../../../utils/auth-guard'
import { rejectWhileActingAsAthlete } from '../../../../../utils/acting-as-athlete'
import { createUserNotification } from '../../../../../utils/notifications'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['coaching:write'])
  rejectWhileActingAsAthlete(event.context.session)
  const requestId = getRouterParam(event, 'requestId')

  if (!requestId) {
    throw createError({ statusCode: 400, message: 'Request id is required.' })
  }

  try {
    const request = await coachingRepository.declineCoachingRequest(user.id, requestId)

    try {
      await createUserNotification(request.athleteId, {
        ...coachingRequestNotice(
          await userRepository.getUiLanguage(request.athleteId),
          'declined',
          user.name
        ),
        icon: 'i-ph-x-circle-bold',
        link: '/coaching'
      })
    } catch (notifyError) {
      console.error('[DeclineCoachingRequest] Failed to notify athlete:', notifyError)
    }

    return request
  } catch (error: any) {
    const statusCodes: Record<string, number> = {
      'Request not found': 404,
      'Request already reviewed': 409
    }
    throw createError({
      statusCode: statusCodes[error?.message] ?? 400,
      message: error?.message || 'Could not decline coaching request.'
    })
  }
})
