import { requireAuth } from '../../../../../utils/auth-guard'
import { z } from 'zod/v3'
import { countScheduledLibrarySession } from '../../../../../utils/library-usage'
import {
  assertPlannedDuration,
  createPlannedWorkoutForUser
} from '../../../../../utils/planned-workout-service'
import { requireCoachAccessToAthlete } from '../../../../../utils/coaching-auth'

const paramsSchema = z.object({
  id: z.string()
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event)
  const { id: athleteId } = await getValidatedRouterParams(event, paramsSchema.parse)
  await requireCoachAccessToAthlete(event, athleteId, ['coaching:write'])
  const body = (await readBody(event)) ?? {}
  assertPlannedDuration(body)
  const result = await createPlannedWorkoutForUser(athleteId, body)
  if (!result.repeated) {
    await countScheduledLibrarySession(event, user, body.libraryTemplateId)
  }
  return result
})
