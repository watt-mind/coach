import type { H3Event } from 'h3'

export { CHAT_REVIEW_NOTICE_LINK } from '../../../shared/chat-review-notice'
export const AI_DATA_NOTICE_EVENT = 'chat-review-notice'

/** The chat review starts once the athlete has read the notice, so nobody else can read it for them. */
export function isAthleteThemselves(event: H3Event) {
  const { authType, session, isOfficialApp } = event.context
  return authType === 'session'
    ? !session?.user?.isCoaching && !session?.user?.isImpersonating
    : authType === 'oauth' && !!isOfficialApp
}
