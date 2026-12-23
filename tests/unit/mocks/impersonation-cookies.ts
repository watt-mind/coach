import { createImpersonationCookie } from '../../../server/utils/impersonation'

/** Request cookies of a signed-in admin who impersonates the given user. */
export function impersonationCookies(userId: string) {
  const session = 'next-auth.session-token=admin-session'
  const event = { node: { req: { headers: { cookie: session } } } } as any
  return `${session}; auth.impersonated_user_id=${createImpersonationCookie(event, userId)}`
}
