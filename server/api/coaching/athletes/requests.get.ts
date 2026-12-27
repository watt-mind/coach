import { requireAuth } from '../../../utils/auth-guard'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['coaching:write'])
  rejectWhileActingAsAthlete(event.context?.session)
  return await coachingRepository.getPendingCoachingRequestsForCoach(user.id)
})
