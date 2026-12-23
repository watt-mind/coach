import { getCookie } from 'h3'
import type { H3Event } from 'h3'
import type { Prisma } from '@prisma/client'
import { sanitizeCallbackUrl } from '../../shared/safe-callback-url'
import { logAction } from './audit'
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

function hasVerifiedEmail(
  candidate: Pick<LinkCandidate, 'provider' | 'providerAccountId' | 'email' | 'emailVerified'>
): boolean {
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

/**
 * Links a provider account that confirms `verifiedEmail` for its user, and records that.
 *
 * If the address was known to be unconfirmed until now, whoever created the account may not be
 * its owner. Everything that gives access from before then ends, and the earlier sign-in methods
 * work again after they are connected once more from a session. Nothing ends for accounts from
 * before this was recorded, or when a session shows that the same person did both.
 */
export async function linkConfirmingAccount(
  account: Prisma.AccountUncheckedCreateInput,
  { verifiedEmail, hasSession }: { verifiedEmail: string; hasSession: boolean }
) {
  const { userId } = account
  const { linked, isReset } = await prisma.$transaction(async (tx) => {
    const confirm = (emailOwnershipConfirmed: false | null) =>
      tx.user.updateMany({
        where: { id: userId, email: verifiedEmail, emailOwnershipConfirmed },
        data: { emailOwnershipConfirmed: true }
      })
    const wasUnconfirmed = (await confirm(false)).count > 0
    if (!wasUnconfirmed) await confirm(null)

    const isReset = wasUnconfirmed && !hasSession
    if (isReset) {
      await tx.account.updateMany({
        where: { userId },
        data: { confirmationRequiredAt: new Date() }
      })
      await tx.session.deleteMany({ where: { userId } })
      await tx.oAuthAuthCode.deleteMany({ where: { userId } })
      await tx.oAuthToken.deleteMany({ where: { userId } })
      await tx.apiKey.deleteMany({ where: { userId } })
    }
    return { linked: await tx.account.create({ data: account }), isReset }
  })

  if (isReset) {
    await logAction({
      userId,
      action: 'EARLIER_SIGN_IN_METHODS_RESET',
      metadata: { provider: account.provider }
    })
  }
  return linked
}

export async function evaluateProviderSignIn(
  { user, account, profile }: { user: any; account: any; profile?: any },
  event: H3Event | null
): Promise<ProviderSignInDecision> {
  const provider: string = account.provider
  const providerAccountId = String(account.providerAccountId)

  const linked = await prisma.account.findUnique({
    where: { provider_providerAccountId: { provider, providerAccountId } },
    select: { confirmationRequiredAt: true, user: { select: { id: true, deactivatedAt: true } } }
  })
  if (linked) {
    if (linked.user.deactivatedAt) return 'deactivated'
    if (!linked.confirmationRequiredAt) return 'allow'

    const sessionUser = await findSessionUser(event)
    if (sessionUser?.id !== linked.user.id) return 'refuse'
    await prisma.account.update({
      where: { provider_providerAccountId: { provider, providerAccountId } },
      data: { confirmationRequiredAt: null }
    })
    return 'allow'
  }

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

  const claim = { provider, providerAccountId, email, emailVerified: profile?.email_verified }
  // Read again when next-auth creates the user or links the account.
  if (event) event.context.providerEmail = { address: email, isConfirmed: hasVerifiedEmail(claim) }

  return decideUnlinkedSignIn({
    ...claim,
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
