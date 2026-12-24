/** How adding a login method to the signed-in account ended. */
export const LOGIN_LINK_RESULTS = ['linked', 'in-use', 'acting-as', 'failed'] as const
export type LoginLinkResult = (typeof LOGIN_LINK_RESULTS)[number]

export const LOGIN_LINK_QUERY = 'login_link'

/** The settings page with the login methods, which shows the result if there is one. */
export function loginLinkResultPath(result?: LoginLinkResult): string {
  return `/profile/settings${result ? `?${LOGIN_LINK_QUERY}=${result}` : ''}`
}
