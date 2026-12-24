import { createHash } from 'node:crypto'
import {
  deleteCookie,
  getCookie,
  getHeader,
  getResponseHeader,
  readBody,
  removeResponseHeader,
  setCookie,
  setResponseHeader
} from 'h3'
import type { H3Event } from 'h3'
import type { Prisma } from '@prisma/client'
import { appSignInCallback, sanitizeCallbackUrl } from '../../shared/safe-callback-url'
import { deleteUserHandoffs, isHttpsRequest } from './app-web-handoff'
import { logAction } from './audit'
import { prisma } from './db'
import { getImpersonatedUserId } from './impersonation'
import { createUserNotification } from './notifications'
import { ACCESS_RESET_EVENT, sendToUser } from './ws-state'

const SESSION_COOKIE_NAMES = ['__Secure-next-auth.session-token', 'next-auth.session-token']
/** One name for every environment. An older cookie with the `__Secure-` prefix is not read any more. */
export const CALLBACK_COOKIE_NAME = 'next-auth.callback-url'
const LINK_INTENT_COOKIE_NAME = 'coachwatts.link-login'
export const ACT_AS_COOKIE_NAME = 'coach_wattz_act_as_user'
const SESSION_SENT_COOKIE_NAME = 'coachwatts.session-sent'

export type ProviderSignInDecision = 'allow' | 'allow-with-session' | 'refuse' | 'deactivated'

interface LinkCandidate {
  provider: string
  providerAccountId: string
  /** Address the account would be matched on, as our provider mapping returned it. */
  email: string | null | undefined
  /** `email_verified` from the provider's own profile. Apple may send it as a string. */
  emailVerified?: unknown
  sessionUser: { deactivatedAt: Date | null } | null
  emailUser: {
    id: string
    deactivatedAt: Date | null
    signInMethodsResetAt: Date | null
  } | null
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

export function hasVerifiedEmail(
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
  // After a reset, a connection only keeps syncing data. Signing in with it takes connecting it
  // from a session, which adds an `Account`.
  if (integrationUserId === emailUser.id && !emailUser.signInMethodsResetAt) return 'allow'
  return hasVerifiedEmail(candidate) ? 'allow' : 'refuse'
}

/** The browser's session and its user. Works on /api/auth routes, where getServerSession() does not. */
export async function findOpenSession(event: H3Event | null) {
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
    if (session && session.expires > new Date()) return { sessionToken, user: session.user }
  }
  return null
}

/** The user whose browser session this is. */
export async function findSessionUser(event: H3Event | null) {
  return (await findOpenSession(event))?.user ?? null
}

/**
 * Whether the settings on screen are someone else's, for a coach acting as an athlete or an admin
 * impersonating a user. A login added there would go to the coach's or admin's own account.
 */
export async function isActingAsOther(event: H3Event): Promise<boolean> {
  if (getImpersonatedUserId(event)) return true
  const actAsUserId = getHeader(event, 'x-act-as-user') || getCookie(event, ACT_AS_COOKIE_NAME)
  return Boolean(actAsUserId) && actAsUserId !== (await findSessionUser(event))?.id
}

function readSessionToken(event: H3Event): string | undefined {
  for (const name of SESSION_COOKIE_NAMES) {
    const token = getCookie(event, name)
    if (token) return token
  }
  return undefined
}

export const sessionFingerprint = (sessionToken: string) =>
  createHash('sha256').update(sessionToken).digest('hex')

/**
 * Remembers whether a sign-in with a provider was started to add it to the signed-in account, which
 * the settings ask for with `link`. Any other sign-in gets its own session: someone else may still
 * be signed in on this browser.
 */
export async function rememberLinkIntent(event: H3Event) {
  const body = await readBody(event).catch(() => null)
  const sessionToken = String(body?.link) === 'true' ? readSessionToken(event) : undefined
  if (!sessionToken) return forgetLinkIntent(event)

  setCookie(event, LINK_INTENT_COOKIE_NAME, sessionFingerprint(sessionToken), {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttpsRequest(event),
    path: '/',
    maxAge: 15 * 60
  })
}

export function forgetLinkIntent(event: H3Event) {
  deleteCookie(event, LINK_INTENT_COOKIE_NAME, { path: '/' })
}

/** The browser's session as one of this user. Whether it is, is checked when it is used. */
export function linkingSession(event: H3Event | null, userId: string): LinkingSession | null {
  const sessionToken = event && readSessionToken(event)
  return sessionToken ? { userId, fingerprint: sessionFingerprint(sessionToken) } : null
}

/** Whether this sign-in was started from the session the browser still has, to add a login to it. */
function addsLoginToSession(event: H3Event | null): boolean {
  if (!event) return false
  const sessionToken = readSessionToken(event)
  return Boolean(
    sessionToken && getCookie(event, LINK_INTENT_COOKIE_NAME) === sessionFingerprint(sessionToken)
  )
}

/**
 * Takes cookies out of a response that could undo a sign-in in progress. Every open page asks for its
 * session each second. It names itself as the callback, and an answer that arrives late would put the
 * earlier session back or clear the new one. Once a day the session cookie passes, to extend it.
 */
export function dropPolledCookies(event: H3Event) {
  const cookies = [getResponseHeader(event, 'set-cookie') ?? []].flat().map(String)
  const isDue = !getCookie(event, SESSION_SENT_COOKIE_NAME)
  let extendsSession = false
  const kept = cookies.filter((cookie) => {
    const [name = '', value] = cookie.split(/[=;]/)
    if (!SESSION_COOKIE_NAMES.includes(name)) return name !== CALLBACK_COOKIE_NAME
    extendsSession = isDue && Boolean(value)
    return extendsSession
  })
  removeResponseHeader(event, 'set-cookie')
  if (kept.length) setResponseHeader(event, 'set-cookie', kept)
  if (extendsSession) {
    setCookie(event, SESSION_SENT_COOKIE_NAME, '1', {
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttpsRequest(event),
      path: '/',
      maxAge: 24 * 60 * 60
    })
  }
}

/** Tells the user what has to be renewed after a reset, if it ended anything. */
async function notifyAccessEnded(
  userId: string,
  ended: {
    methods: number
    sessions: number
    appTokens: number
    apiKeys: number
    telegram: number
    coachingInvites: number
    coaches: number
    teams: number
    shareLinks: number
  }
) {
  const { methods, ...access } = ended
  if (!Object.values(access).some(Boolean)) return

  const steps = [
    ended.sessions && 'sign in again on your other browsers',
    ended.appTokens && 'sign in again in the mobile app and connected apps',
    ended.apiKeys && 'create new API keys',
    ended.telegram && 'connect Telegram again in your app settings',
    ended.coachingInvites && 'send your coaching invite or request again',
    ended.coaches && 'invite your coach again',
    ended.teams && 'join your team again',
    ended.shareLinks && 'create new share links',
    methods && 'link your earlier login methods again in your profile settings'
  ].filter(Boolean)
  try {
    await createUserNotification(userId, {
      title: 'Some access needs to be renewed',
      message: `Your email address is now confirmed, and access from before then has ended. To renew it: ${steps.join('; ')}.`,
      icon: 'i-ph-key-bold',
      link: '/profile/settings'
    })
  } catch {
    // Logged by the helper. The sign-in itself goes on.
  }
}

/** A session that a login is being added from. */
export interface LinkingSession {
  userId: string
  /** Of its token, see `sessionFingerprint`. */
  fingerprint: string
}

/** P2034 from Prisma's own queries, P2010 with the Postgres code from raw ones. */
function isDeadlock(error: any): boolean {
  return (
    error?.code === 'P2034' ||
    (error?.code === 'P2010' && JSON.stringify(error.meta ?? {}).includes('40P01'))
  )
}

/** The user row can be held for a while, by a plan being saved for example. */
async function runLocking<T>(change: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  const run = () => prisma.$transaction(change, { timeout: 45_000 })
  return run().catch((error) => {
    if (!isDeadlock(error)) throw error
    return run()
  })
}

const lockUser = (tx: Prisma.TransactionClient, userId: string) =>
  tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`

/**
 * Changes the logins of a user while the session that asked for it is open, or returns null.
 *
 * The lock comes first. A reset of the account's access that is already running then finishes before
 * the session is looked up, and a later one sees the change.
 */
export async function changeLoginsFrom<T>(
  { userId, fingerprint }: LinkingSession,
  change: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T | null> {
  return runLocking(async (tx) => {
    await lockUser(tx, userId)
    const sessions = await tx.session.findMany({
      where: { userId, expires: { gt: new Date() }, user: { deactivatedAt: null } },
      select: { sessionToken: true }
    })
    const isOpen = sessions.some((row) => sessionFingerprint(row.sessionToken) === fingerprint)
    return isOpen ? change(tx) : null
  })
}

/** Records that a provider confirmed the address. Returns whether it was unconfirmed until now. */
async function confirmEmail(tx: Prisma.TransactionClient, userId: string, email: string) {
  const confirm = (emailOwnershipConfirmed: false | null) =>
    tx.user.updateMany({
      where: { id: userId, email, emailOwnershipConfirmed },
      data: { emailOwnershipConfirmed: true }
    })
  const wasUnconfirmed = (await confirm(false)).count > 0
  if (!wasUnconfirmed) await confirm(null)
  return wasUnconfirmed
}

/**
 * Adds a login for `changeLoginsFrom`. It ends no earlier access, because the session shows that the
 * same person did both.
 */
export async function addLogin(
  tx: Prisma.TransactionClient,
  account: Prisma.AccountUncheckedCreateInput,
  verifiedEmail: string | null
) {
  if (verifiedEmail) await confirmEmail(tx, account.userId, verifiedEmail)
  return tx.account.create({ data: account })
}

/**
 * Links a provider account that confirms `verifiedEmail` for its user, without a session, and
 * records that.
 *
 * If the address was known to be unconfirmed until now, whoever created the account may not be
 * its owner. Everything that gives access from before then ends, also for coaches, teams and holders
 * of share links, and the earlier sign-in methods work again after they are connected once more
 * from a session. The user's own athletes, teams and developer apps stay. Nothing ends for accounts from
 * before this was recorded.
 */
export async function linkConfirmingAccount(
  account: Prisma.AccountUncheckedCreateInput,
  verifiedEmail: string
) {
  const { userId } = account
  const confirmAndLink = async (tx: Prisma.TransactionClient) => {
    let ended: Parameters<typeof notifyAccessEnded>[1] | null = null
    if (await confirmEmail(tx, userId, verifiedEmail)) {
      const resetAt = new Date()
      // Stays on the user, since disconnecting a provider can delete its account row.
      await tx.user.update({ where: { id: userId }, data: { signInMethodsResetAt: resetAt } })
      await tx.oAuthAuthCode.deleteMany({ where: { userId } })
      await deleteUserHandoffs(tx, userId)
      const appTokens = await tx.oAuthToken.deleteMany({ where: { userId } })
      const apiKeys = await tx.apiKey.deleteMany({ where: { userId } })
      // The link token goes first: a redemption in progress then finishes before the
      // connection is removed, or fails. Expired links need no renewal, so they go uncounted.
      await tx.shareToken.deleteMany({
        where: {
          userId,
          OR: [{ resourceType: 'TELEGRAM_LINK' }, { expiresAt: { lte: resetAt } }]
        }
      })
      const shareLinks = await tx.shareToken.deleteMany({ where: { userId } })
      const telegram = await tx.integration.deleteMany({
        where: { userId, provider: 'telegram' }
      })
      // The mobile app registers its device again when it signs in.
      await tx.mobilePushDevice.deleteMany({ where: { userId } })
      // Invitations and requests that would still let a coach in. They go before the coaches:
      // one being accepted right now then finishes first, and its relationship is removed too.
      const invites = await tx.coachingInvite.updateMany({
        where: { athleteId: userId, status: 'PENDING', expiresAt: { gt: resetAt } },
        data: { status: 'EXPIRED' }
      })
      const requests = await tx.coachingRequest.updateMany({
        where: { athleteId: userId, status: 'PENDING' },
        data: { status: 'CANCELLED', reviewedAt: resetAt }
      })
      // Waits for a sign-in, or a coach's or team's invitation this user is accepting right now,
      // whose new rows reference the user, so that the changes below see them.
      await lockUser(tx, userId)
      const methods = await tx.account.updateMany({
        where: { userId },
        data: { confirmationRequiredAt: resetAt }
      })
      const sessions = await tx.session.deleteMany({ where: { userId } })
      const coaches = await tx.coachingRelationship.deleteMany({ where: { athleteId: userId } })
      const teams = await tx.teamMember.deleteMany({ where: { userId, role: 'ATHLETE' } })
      await tx.athleteGroupMember.deleteMany({ where: { athleteId: userId } })
      ended = {
        methods: methods.count,
        sessions: sessions.count,
        appTokens: appTokens.count,
        apiKeys: apiKeys.count,
        telegram: telegram.count,
        coachingInvites: invites.count + requests.count,
        coaches: coaches.count,
        teams: teams.count,
        shareLinks: shareLinks.count
      }
    }
    return { linked: await tx.account.create({ data: account }), ended }
  }

  const { linked, ended } = await runLocking(confirmAndLink)

  if (ended) {
    try {
      await sendToUser(userId, { type: ACCESS_RESET_EVENT })
    } catch (error) {
      console.error('Failed to announce an access reset:', error)
    }
    await logAction({
      userId,
      action: 'EARLIER_SIGN_IN_METHODS_RESET',
      metadata: { provider: account.provider }
    })
    await notifyAccessEnded(userId, ended)
  }
  return linked
}

interface ProviderLogin {
  provider: string
  providerAccountId: string
}

/**
 * Links a provider account that confirms no address. A reset may have run since the sign-in was
 * allowed; the login then has to be connected from a session, like the user's earlier ones.
 */
export async function linkUnconfirmedAccount<T>(
  { provider, providerAccountId }: ProviderLogin,
  create: () => Promise<T>
): Promise<T> {
  const linked = await create()
  await prisma.account.updateMany({
    where: { provider, providerAccountId, user: { signInMethodsResetAt: { not: null } } },
    data: { confirmationRequiredAt: new Date() }
  })
  return linked
}

/**
 * Creates the session of a sign-in, or returns null if a reset suspended its login in the meantime.
 *
 * The insert references the user, so it waits for a reset that holds the row. The login is looked up
 * after that. A reset that comes later deletes the session itself. This way a sign-in never holds
 * one lock while it waits for another.
 */
export async function createSessionFor<T>(
  login: ProviderLogin,
  sessionToken: string,
  create: () => Promise<T>
): Promise<T | null> {
  const session = await create()
  const account = await prisma.account.findUnique({
    where: { provider_providerAccountId: login },
    select: { confirmationRequiredAt: true }
  })
  if (!account?.confirmationRequiredAt) return session
  await prisma.session.deleteMany({ where: { sessionToken } })
  return null
}

export async function evaluateProviderSignIn(
  { user, account, profile }: { user: any; account: any; profile?: any },
  event: H3Event | null
): Promise<ProviderSignInDecision> {
  const provider: string = account.provider
  const providerAccountId = String(account.providerAccountId)

  const startsNewSession = !addsLoginToSession(event)
  // Read again when next-auth looks for a session.
  if (event) event.context.providerStartsNewSession = startsNewSession
  // Read again when next-auth creates the session.
  if (event) event.context.providerLogin = { provider, providerAccountId }

  const linked = await prisma.account.findUnique({
    where: { provider_providerAccountId: { provider, providerAccountId } },
    select: { confirmationRequiredAt: true, user: { select: { id: true, deactivatedAt: true } } }
  })
  if (linked) {
    if (linked.user.deactivatedAt) return 'deactivated'
    if (!linked.confirmationRequiredAt) return 'allow'

    const session = startsNewSession ? null : linkingSession(event, linked.user.id)
    const reconnected =
      session &&
      (await changeLoginsFrom(session, (tx) =>
        tx.account.update({
          where: { provider_providerAccountId: { provider, providerAccountId } },
          data: { confirmationRequiredAt: null }
        })
      ))
    return reconnected ? 'allow-with-session' : 'refuse'
  }

  // Without a linked account next-auth passes the mapped provider profile as `user`.
  const email: string | null | undefined = user?.email
  const [sessionUser, emailUser, integration] = await Promise.all([
    startsNewSession ? null : findSessionUser(event),
    email
      ? prisma.user.findUnique({
          where: { email },
          select: { id: true, deactivatedAt: true, signInMethodsResetAt: true }
        })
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

/** Local address the browser goes to after this sign-in, or null if there is none. */
function signInDestination(event: H3Event | null): string | null {
  const stored = event && getCookie(event, CALLBACK_COOKIE_NAME)
  if (!stored) return null
  try {
    const url = new URL(stored, 'http://localhost')
    return sanitizeCallbackUrl(`${url.pathname}${url.search}`, '') || null
  } catch {
    return null
  }
}

/**
 * Sign-in page address after a refused link. Keeps where the person was going, so an
 * app that started the sign-in still gets its answer once they use their earlier method.
 */
export function accountNotLinkedPath(event: H3Event | null): string {
  const path = signInDestination(event)
  // /login sends a browser that still has a session to its dashboard, and the app gets no answer.
  const base = `${appSignInCallback(path) ? '/oauth' : ''}/login?error=OAuthAccountNotLinked`
  if (!path || path === '/' || /^\/(login|join)\/?(\?|$)/.test(path)) return base
  return `${base}&callbackUrl=${encodeURIComponent(path)}`
}
