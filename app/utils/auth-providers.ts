/** Accounts a visitor can sign in or up with, in the order of the buttons. */
export const AUTH_PROVIDERS = ['apple', 'google', 'strava', 'intervals'] as const
export type AuthProvider = (typeof AUTH_PROVIDERS)[number]
