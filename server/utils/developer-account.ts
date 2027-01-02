import type { PrismaClient } from '@prisma/client'
import type { H3Event } from 'h3'
import { createError } from 'h3'
import { prisma } from './db'

/**
 * A developer account belongs to somebody who connects an app to our API. It accepts a statement
 * about made-up test data (`/onboarding/developer`) in place of the health consent, so no service
 * and no phone may bring real data into it. Giving the health consent makes it an athlete account.
 */
export interface ConsentState {
  healthConsentAcceptedAt?: Date | string | null
  developerStatementAcceptedAt?: Date | string | null
}

export const DEVELOPER_ACCOUNT_LIMIT =
  'Developer accounts only hold test data. Switch to an athlete account to do this.'

export function isDeveloperAccount(user: ConsentState | null | undefined): boolean {
  return Boolean(user?.developerStatementAcceptedAt && !user.healthConsentAcceptedAt)
}

/** Our own app sends what the phone and the watch recorded, which is real health data. */
export function rejectOfficialAppForDevelopers(
  user: ConsentState | null | undefined,
  isOfficialApp: boolean | null | undefined
) {
  if (isOfficialApp && isDeveloperAccount(user)) {
    throw createError({ statusCode: 403, message: DEVELOPER_ACCOUNT_LIMIT })
  }
}

export async function hasDeveloperAccount(userId: string): Promise<boolean> {
  return isDeveloperAccount(
    await prisma.user.findUnique({
      where: { id: userId },
      select: { healthConsentAcceptedAt: true, developerStatementAcceptedAt: true }
    })
  )
}

/** Requests of a signed-in browser that connect a service or fetch data from one. */
export function isConnectRequest(path: string | undefined): boolean {
  // The router ignores the query and slashes at the end, so they must not hide the route.
  const route = (path ?? '').split('?')[0]!.replace(/\/+$/, '')
  return /^\/api\/integrations\/(?:[^/]+\/(?:authorize|callback|connect|sync-profile)|hevy|intervals|liftosaur|sync)$/.test(
    route
  )
}

export async function rejectConnectingForDevelopers(event: H3Event, userId: string) {
  if (isConnectRequest(event.path) && (await hasDeveloperAccount(userId))) {
    throw createError({ statusCode: 403, message: DEVELOPER_ACCOUNT_LIMIT })
  }
}

/** Signing in with one of these stores tokens that could fetch data. Signing in works without. */
export const dropServiceTokens = (db: Pick<PrismaClient, 'account'>, userId: string) =>
  db.account.updateMany({
    where: { userId, provider: { in: ['intervals', 'strava'] } },
    data: { access_token: null, refresh_token: null, expires_at: null, scope: null }
  })
