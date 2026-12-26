import { requireAuth } from '../../../utils/auth-guard'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'
import { withAnswerLabels } from '../../../utils/coaching-request-answers'
import { prisma } from '../../../utils/db'
import { resolveCoachPublicProfile } from '../../../utils/public-presence'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['coaching:write'])
  rejectWhileActingAsAthlete(event.context?.session)
  const requests = await coachingRepository.getPendingCoachingRequestsForCoach(user.id)
  if (requests.length === 0) return requests

  const coach = await prisma.user.findUnique({ where: { id: user.id } })
  const fields = coach ? resolveCoachPublicProfile(coach).startPage?.form?.fields : undefined
  return withAnswerLabels(requests, fields || [])
})
