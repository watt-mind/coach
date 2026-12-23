import { getCookie } from 'h3'
import type { H3Event } from 'h3'
import { sanitizeCallbackUrl } from '../../shared/safe-callback-url'
import { prisma } from './db'

const SESSION_COOKIE_NAMES = ['__Secure-next-auth.session-token', 'next-auth.session-token']
const CALLBACK_COOKIE_NAMES = ['__Secure-next-auth.callback-url', 'next-auth.callback-url']

export type ProviderSignInDecision = 'allow' | 'allow-with-session' | 'refuse' | 'deactivated'

interface LinkCandidate {
  provider: string
  providerAccountId: string
  /** Address the account would be matched on, as our provider mapping returned it. */
  email: string | null | undefined
  /** `email_verified` from the provider's own profile. Apple may send it as a string. */
  emailVerified?: unknown
  sessionUser: { deactivatedAt: Date | null } | null
  emailUser: { id: string; deactivatedAt: Date | null } | null
  integrationUserId: string | null
  /** The provider account is connected to some user, but in a way that proves nothing. */
  hasUnprovenConnection?: boolean
}

/**
 * Whether a stored connection shows that its user owns the provider account. An Intervals.icu
 * connection made with an API key does not: the athlete ID was typed in, and one key can read
 * several athletes.
 */
export function provesAccountOwnership(integration: {
  provider: string
  scope: string | null
  refreshToken: string | null
}): boolean {
  if (integration.provider !== 'intervals') return true
  return Boolean(integration.scope || integration.refreshToken)
}

function hasVerifiedEmail(candidate: LinkCandidate): boolean {
  const { provider, providerAccountId, email, emailVerified } = candidate
  if (provider === 'google') return emailVerified === true
  if (provider === 'apple') return emailVerified !== false && emailVerified !== 'false'
  // Our own placeholder address is built from the provider account id itself.
  return email === `${providerAccountId}@${provider}.coachwatts.com`.toLowerCase()
}

/** Decides a sign-in with a provider account that is not linked to any user yet. */
export function decideUnlinkedSignIn(candidate: LinkCandidate): ProviderSignInDecision {
  const { sessionUser, emailUser, integrationUserId } = candidate

  if (sessionUser) return sessionUser.deactivatedAt ? 'deactivated' : 'allow-with-session'
  // A new account here would be a second, empty one: the connection stays with the other user.
  if (!emailUser) return candidate.hasUnprovenConnection ? 'refuse' : 'allow'
  if (emailUser.deactivatedAt) return 'deactivated'
  if (integrationUserId === emailUser.id) return 'allow'
  return hasVerifiedEmail(candidate) ? 'allow' : 'refuse'
}

/** The user whose browser session this is. Works on /api/auth routes, where getServerSession() does not. */
export async function findSessionUser(event: H3Event | null) {
  if (!event) return null
  for (const name of SESSION_COOKIE_NAMES) {
    const sessionToken = getCookie(event, name)
    if (!sessionToken) continue
    const session = await prisma.session.findUnique({
      where: { sessionToken },
      select: {
        expires: true,
        user: { select: { id: true, name: true, email: true, deactivatedAt: true } }
      }
    })
    if (session && session.expires > new Date()) return session.user
  }
  return null
}

export async function evaluateProviderSignIn(
  { user, account, profile }: { user: any; account: any; profile?: any },
  event: H3Event | null
): Promise<ProviderSignInDecision> {
  const provider: string = account.provider
  const providerAccountId = String(account.providerAccountId)

  const linked = await prisma.account.findUnique({
    where: { provider_providerAccountId: { provider, providerAccountId } },
    select: { user: { select: { deactivatedAt: true } } }
  })
  if (linked) return linked.user.deactivatedAt ? 'deactivated' : 'allow'

  // Without a linked account next-auth passes the mapped provider profile as `user`.
  const email: string | null | undefined = user?.email
  const [sessionUser, emailUser, integration] = await Promise.all([
    findSessionUser(event),
    email
      ? prisma.user.findUnique({ where: { email }, select: { id: true, deactivatedAt: true } })
      : null,
    prisma.integration.findUnique({
      where: { provider_externalUserId: { provider, externalUserId: providerAccountId } },
      select: { userId: true, provider: true, scope: true, refreshToken: true }
    })
  ])

  const isProven = Boolean(integration && provesAccountOwnership(integration))

  return decideUnlinkedSignIn({
    provider,
    providerAccountId,
    email,
    emailVerified: profile?.email_verified,
    sessionUser,
    emailUser,
    integrationUserId: isProven ? integration!.userId : null,
    hasUnprovenConnection: Boolean(integration) && !isProven
  })
}

/**
 * Sign-in page address after a refused link. Keeps where the person was going, so an
 * app that started the sign-in still gets its answer once they use their earlier method.
 */
export function accountNotLinkedPath(event: H3Event | null): string {
  const base = '/login?error=OAuthAccountNotLinked'
  const stored = event && CALLBACK_COOKIE_NAMES.map((name) => getCookie(event, name)).find(Boolean)
  if (!stored) return base

  try {
    const url = new URL(stored, 'http://localhost')
    const path = sanitizeCallbackUrl(`${url.pathname}${url.search}`, '')
    if (!path || path === '/' || /^\/(login|join)\/?(\?|$)/.test(path)) return base
    return `${base}&callbackUrl=${encodeURIComponent(path)}`
  } catch {
    return base
  }
}
