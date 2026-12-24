import { createError } from 'h3'
import type { CustomSession } from './session'

/** Account matters stay with the athlete: answers 403 while a coach acts as them. */
export function rejectWhileActingAsAthlete(session: CustomSession | null | undefined) {
  if (session?.user?.isCoaching) {
    throw createError({
      statusCode: 403,
      message: 'This is not available while acting as an athlete'
    })
  }
}
