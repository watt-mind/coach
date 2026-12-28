import { z } from 'zod/v3'
import { requireAuth } from '../../../utils/auth-guard'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'
import { updateMobilePushPreferences } from '../../../utils/mobile-push-preferences'

/**
 * PUT /api/mobile/devices/preferences
 *
 * Body (watts-mobile): { preferences: { RECOMMENDATION_READY, ... } }
 * Also accepts a flat preferences object for convenience.
 */
const prefsSchema = z.object({
  RECOMMENDATION_READY: z.boolean().optional(),
  WORKOUT_ANALYSIS_READY: z.boolean().optional(),
  SYNC_COMPLETED: z.boolean().optional(),
  COACH_MESSAGE: z.boolean().optional()
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['profile:write'])
  rejectWhileActingAsAthlete(event.context.session)
  const body = await readBody(event)
  // Not a union: a wrapper with an invalid value would pass as an empty flat object
  const validation = prefsSchema.safeParse(
    body && typeof body === 'object' && 'preferences' in body ? body.preferences : body
  )
  if (!validation.success) {
    throw createError({ statusCode: 400, message: validation.error.message })
  }
  return updateMobilePushPreferences(user.id, validation.data)
})
