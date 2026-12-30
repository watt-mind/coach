/**
 * Until version 0.5.37 the email footer had one link, "manage your email preferences", and opening
 * it unsubscribed the person from all optional emails. Whoever was unsubscribed before this time
 * may not have meant it, so Today asks them once. Whoever still opens the link in an older email later
 * is not asked, because the server can't tell that link from the new unsubscribe link.
 */
export const UNCLEAR_UNSUBSCRIBE_UNTIL = new Date('2026-12-29T10:45:10Z')
