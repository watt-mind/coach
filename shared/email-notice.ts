/**
 * Until version 0.5.37 the email footer had one link, "manage your email preferences", and opening
 * it unsubscribed the person from all optional emails. Whoever was unsubscribed before this time
 * may not have meant it, so Today asks them once. Later unsubscribes are deliberate.
 */
export const UNCLEAR_UNSUBSCRIBE_UNTIL = new Date('2026-12-30T00:00:00Z')
