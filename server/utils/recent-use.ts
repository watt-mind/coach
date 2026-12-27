import type { Prisma } from '@prisma/client'

const RECENT_USE_DAYS = 14
const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Athletes who used the web or mobile app lately; the mobile app also counts when it only syncs. Automatic work that costs AI calls, or that
 * nobody would read, is only done for them. A web session is renewed once a day while it is used;
 * `lastLoginAt` does not change for those who stay signed in.
 */
export function recentlyUsedWhere(now: Date = new Date()): Prisma.UserWhereInput {
  const recently = { gte: new Date(now.getTime() - RECENT_USE_DAYS * DAY_MS) }
  return {
    OR: [
      { lastLoginAt: recently },
      { sessions: { some: { updatedAt: recently } } },
      // Not the tokens of other apps, which send data without the athlete.
      { oauthTokens: { some: { lastUsedAt: recently, app: { isOfficial: true } } } }
    ]
  }
}
