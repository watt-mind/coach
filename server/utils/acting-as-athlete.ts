import type { H3Event } from 'h3'
import { createError, getCookie, getHeader } from 'h3'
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

/**
 * A key, code or link opened for another account outlives the session it was made in, and no longer
 * shows who made it. So neither a coach nor an admin can make one while they act as somebody else.
 */
export function rejectCredentialsForOthers(session: CustomSession | null | undefined) {
  if (session?.user?.isCoaching || session?.user?.isImpersonating) {
    throw createError({
      statusCode: 403,
      message: 'Exit the athlete view first. This works only for your own account.'
    })
  }
}

export type AnalyticsViewer = string | { id: string; ownDataOnly: true }

/** While a coach acts as an athlete, the people this athlete coaches stay out of reach. */
export function getAnalyticsViewer(
  userId: string,
  session: CustomSession | null | undefined
): AnalyticsViewer {
  return session?.user?.isCoaching ? { id: userId, ownDataOnly: true } : userId
}

/** True when the request carries an act-as target different from the signed-in user. */
export function hasActAsAthleteSelection(
  event: H3Event | undefined,
  baseUserId?: string | null
): boolean {
  if (!event?.node?.req?.headers) return false
  const actAsUserId =
    getHeader(event, 'x-act-as-user') || getCookie(event, 'coach_wattz_act_as_user')
  return Boolean(actAsUserId && (!baseUserId || actAsUserId !== baseUserId))
}
