import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { deleteCookie, getCookie, isMethod, readBody, sendRedirect, setCookie } from 'h3'
import type { H3Event } from 'h3'
import { loginLinkResultPath, type LoginLinkResult } from '../../shared/login-link'
import { logAction } from './audit'
import {
  addLogin,
  changeLoginsFrom,
  findOpenSession,
  hasVerifiedEmail,
  sessionFingerprint
} from './auth-account-linking'
import { prisma } from './db'

/**
 * Apple returns with a cross-site POST, for which browsers leave out the session cookie. Adding an
 * Apple login to the signed-in account therefore has its own cookie. It names the user, is only sent
 * to the Apple callback, and counts once, together with the `state` of the sign-in it was made for.
 * A normal Apple sign-in has no `state` and never looks at it.
 */
const LINK_COOKIE_NAME = 'coachwatts.link-apple'
const LINK_TTL_SECONDS = 10 * 60
const IDENTIFIER_PREFIX = 'apple-link:'
const LINK_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'none',
  secure: true,
  path: '/api/auth/callback/apple'
} as const

interface AppleLink {
  userId: string
  /** Fingerprint of the session it was started from, which must still be open at the end. */
  session: string
  state: string
  expires: number
}

function signatureOf(payload: string): Buffer {
  const secret = process.env.NUXT_AUTH_SECRET
  if (!secret) throw new Error('NUXT_AUTH_SECRET is not defined')
  return createHmac('sha256', secret).update(`${LINK_COOKIE_NAME}:${payload}`).digest()
}

function isEqual(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b)
}

function sealLink(link: AppleLink): string {
  const payload = Buffer.from(JSON.stringify(link)).toString('base64url')
  return `${payload}.${signatureOf(payload).toString('base64url')}`
}

function openLink(sealed: string | undefined): AppleLink | null {
  const [payload, signature, ...rest] = (sealed ?? '').split('.')
  if (!payload || !signature || rest.length) return null
  if (!isEqual(Buffer.from(signature, 'base64url'), signatureOf(payload))) return null
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
}

export function forgetAppleLink(event: H3Event) {
  deleteCookie(event, LINK_COOKIE_NAME, LINK_COOKIE_OPTIONS)
}

/** Starts an Apple sign-in that adds the login to the signed-in account. */
export async function startAppleLink(event: H3Event, signIn: () => Promise<any>) {
  const session = await findOpenSession(event)
  if (!session || session.user.deactivatedAt) return { url: loginLinkResultPath('failed') }

  // next-auth then answers with the address of Apple instead of sending the browser there.
  const body = await readBody(event)
  body.json = 'true'
  const response = await signIn()
  const url = URL.canParse(response?.url) ? new URL(response.url) : null
  // Anything else is next-auth's own error page.
  if (url?.origin !== 'https://appleid.apple.com') return response

  const state = randomBytes(32).toString('base64url')
  const expires = Date.now() + LINK_TTL_SECONDS * 1000
  const identifier = `${IDENTIFIER_PREFIX}${session.user.id}`
  await prisma.verificationToken.deleteMany({
    where: {
      identifier: { startsWith: IDENTIFIER_PREFIX },
      OR: [{ identifier }, { expires: { lt: new Date() } }]
    }
  })
  await prisma.verificationToken.create({
    data: { identifier, token: state, expires: new Date(expires) }
  })
  setCookie(
    event,
    LINK_COOKIE_NAME,
    sealLink({
      userId: session.user.id,
      session: sessionFingerprint(session.sessionToken),
      state,
      expires
    }),
    { ...LINK_COOKIE_OPTIONS, maxAge: LINK_TTL_SECONDS }
  )

  url.searchParams.set('state', state)
  return { url: url.toString() }
}

/** The link this callback belongs to. It cannot be used again, whatever happens next. */
async function consumeAppleLink(event: H3Event, state: unknown): Promise<AppleLink | null> {
  const link = openLink(getCookie(event, LINK_COOKIE_NAME))
  forgetAppleLink(event)
  if (!link || typeof state !== 'string') return null
  if (!isEqual(Buffer.from(state), Buffer.from(link.state)) || link.expires <= Date.now()) {
    return null
  }
  const { count } = await prisma.verificationToken.deleteMany({
    where: { identifier: `${IDENTIFIER_PREFIX}${link.userId}`, token: link.state }
  })
  return count === 1 ? link : null
}

/**
 * Runs the callback of Apple. One that was started with `startAppleLink` never signs anyone in: it
 * adds the login to the account that asked for it, or nothing, and returns to the settings.
 */
export async function runAppleCallback(event: H3Event, runCallback: () => Promise<any>) {
  const body = isMethod(event, 'POST') ? await readBody(event) : null
  if (!body?.state) return runCallback()

  const link = await consumeAppleLink(event, body.state)
  if (!link) return sendRedirect(event, loginLinkResultPath('failed'))
  if (body.error === 'user_cancelled_authorize') return sendRedirect(event, loginLinkResultPath())

  // The state is checked above, and next-auth refuses one that it did not create.
  delete body.state
  // Keeps next-auth from sending the browser to its own destination.
  body.json = 'true'
  event.context.appleLink = link
  await runCallback()
  return sendRedirect(event, loginLinkResultPath(event.context.appleLinkResult ?? 'failed'))
}

/** Adds the Apple login that Apple just confirmed to the user who started the link. */
export async function addAppleLogin(
  link: AppleLink,
  { user, account, profile }: { user: any; account: any; profile?: any }
): Promise<LoginLinkResult> {
  const { userId } = link
  const provider = 'apple'
  const providerAccountId = String(account.providerAccountId)

  const confirmsEmail = hasVerifiedEmail({
    provider,
    providerAccountId,
    email: user?.email,
    emailVerified: profile?.email_verified
  })

  // Signing out, or a reset of the account's access, ends a link in progress as well.
  const change = changeLoginsFrom({ userId, fingerprint: link.session }, async (tx) => {
    const linked = await tx.account.findUnique({
      where: { provider_providerAccountId: { provider, providerAccountId } },
      select: { userId: true }
    })
    if (!linked) {
      await addLogin(tx, { ...account, userId }, confirmsEmail ? user.email : null)
      return 'linked'
    }
    if (linked.userId !== userId) return 'in-use'

    const { count } = await tx.account.updateMany({
      where: { provider, providerAccountId, userId },
      data: {
        confirmationRequiredAt: null,
        // Only the latest one can be revoked when the account is deleted.
        ...(account.refresh_token && { refresh_token: account.refresh_token })
      }
    })
    return count ? 'linked' : 'failed'
  })
  const result = await change.catch((error: any) => {
    // Someone signed in with this Apple account for the first time just now.
    if (error?.code === 'P2002') return 'in-use' as const
    throw error
  })
  if (result !== 'linked') return result ?? 'failed'

  await logAction({ userId, action: 'SIGN_IN_METHOD_LINKED', metadata: { provider } })
  return 'linked'
}
