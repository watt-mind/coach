import { randomBytes, randomUUID } from 'node:crypto'
import { createError, deleteCookie, getCookie, getHeader, setCookie } from 'h3'
import type { H3Event } from 'h3'
import type { Prisma } from '@prisma/client'
import { prisma } from './db'

export const APP_WEB_HANDOFF_TTL_SECONDS = 60
export const APP_WEB_HANDOFF_PENDING_TTL_SECONDS = 5 * 60
const IDENTIFIER_PREFIX = 'app-web-handoff:'
const PENDING_IDENTIFIER_PREFIX = 'app-web-handoff-pending:'
const PENDING_COOKIE = 'app-web-handoff-pending'
const PENDING_COOKIE_PATH = '/api/auth/app-web-handoff'

/** Accept only same-origin relative paths: `/…`, no schemes, `//`, or `..`. */
export function sanitizeReturnTo(returnTo: unknown, fallback = '/'): string {
  if (typeof returnTo !== 'string' || !returnTo) return fallback
  const trimmed = returnTo.trim()
  if (!trimmed.startsWith('/')) return fallback
  if (trimmed.startsWith('//')) return fallback
  if (trimmed.includes('://')) return fallback
  if (trimmed.split('/').some((segment) => segment === '..')) return fallback
  return trimmed
}

export function handoffIdentifier(userId: string): string {
  return `${IDENTIFIER_PREFIX}${userId}`
}

export function mintHandoffCode(): string {
  return randomBytes(32).toString('base64url')
}

export async function createAppWebHandoff(userId: string): Promise<{
  code: string
  expiresIn: number
}> {
  const identifier = handoffIdentifier(userId)
  const code = mintHandoffCode()
  const expires = new Date(Date.now() + APP_WEB_HANDOFF_TTL_SECONDS * 1000)

  // One outstanding handoff per user — clear prior unused codes.
  await prisma.verificationToken.deleteMany({ where: { identifier } })
  await prisma.verificationToken.create({
    data: { identifier, token: code, expires }
  })

  return { code, expiresIn: APP_WEB_HANDOFF_TTL_SECONDS }
}

const invalidCode = () =>
  createError({ statusCode: 401, message: 'Invalid or expired handoff code' })

/** Ends every sign-in handoff of a user, whether it is waiting to be opened or confirmed. */
export async function deleteUserHandoffs(tx: Prisma.TransactionClient, userId: string) {
  await tx.verificationToken.deleteMany({
    where: {
      identifier: {
        in: [handoffIdentifier(userId), `${PENDING_IDENTIFIER_PREFIX}${userId}`]
      }
    }
  })
}

async function findActiveHandoffUser(identifier: string, prefix: string) {
  const user = await prisma.user.findUnique({
    where: { id: identifier.slice(prefix.length) },
    select: { id: true, name: true, email: true, deactivatedAt: true }
  })
  return user && !user.deactivatedAt ? user : null
}

async function redeemToken(token: string, prefix: string): Promise<string> {
  const row = await prisma.verificationToken.findFirst({
    where: { token, identifier: { startsWith: prefix } }
  })
  if (!row) throw invalidCode()

  // Delete-then-use so replay fails even if two requests race.
  const deleted = await prisma.verificationToken.deleteMany({
    where: { identifier: row.identifier, token: row.token }
  })
  if (deleted.count === 0) throw invalidCode()
  if (row.expires.getTime() < Date.now()) throw invalidCode()

  const user = await findActiveHandoffUser(row.identifier, prefix)
  if (!user) throw invalidCode()
  return user.id
}

export async function consumeAppWebHandoff(code: string): Promise<string> {
  if (!code || typeof code !== 'string') {
    throw createError({ statusCode: 400, message: 'Missing handoff code' })
  }
  return redeemToken(code, IDENTIFIER_PREFIX)
}

/** Remembers, for this browser only, which account the person still has to confirm. */
export async function createPendingHandoff(event: H3Event, userId: string): Promise<void> {
  const token = mintHandoffCode()
  await prisma.verificationToken.deleteMany({
    where: { identifier: { startsWith: PENDING_IDENTIFIER_PREFIX }, expires: { lt: new Date() } }
  })
  await prisma.verificationToken.create({
    data: {
      identifier: `${PENDING_IDENTIFIER_PREFIX}${userId}`,
      token,
      expires: new Date(Date.now() + APP_WEB_HANDOFF_PENDING_TTL_SECONDS * 1000)
    }
  })
  setCookie(event, PENDING_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: PENDING_COOKIE_PATH,
    secure: isHttpsRequest(event),
    maxAge: APP_WEB_HANDOFF_PENDING_TTL_SECONDS
  })
}

export async function findPendingHandoffUser(event: H3Event) {
  const token = getCookie(event, PENDING_COOKIE)
  if (!token) return null
  const row = await prisma.verificationToken.findFirst({
    where: { token, identifier: { startsWith: PENDING_IDENTIFIER_PREFIX } }
  })
  if (!row || row.expires.getTime() < Date.now()) return null
  return findActiveHandoffUser(row.identifier, PENDING_IDENTIFIER_PREFIX)
}

export async function redeemPendingHandoff(event: H3Event): Promise<string> {
  const token = getCookie(event, PENDING_COOKIE)
  clearPendingCookie(event)
  if (!token) throw invalidCode()
  return redeemToken(token, PENDING_IDENTIFIER_PREFIX)
}

export async function cancelPendingHandoff(event: H3Event): Promise<void> {
  const token = getCookie(event, PENDING_COOKIE)
  clearPendingCookie(event)
  if (!token) return
  await prisma.verificationToken.deleteMany({
    where: { token, identifier: { startsWith: PENDING_IDENTIFIER_PREFIX } }
  })
}

function clearPendingCookie(event: H3Event) {
  deleteCookie(event, PENDING_COOKIE, { path: PENDING_COOKIE_PATH })
}

/** The confirmation page is the only place these requests may come from. */
export function requireSiteOrigin(event: H3Event): void {
  if (getHeader(event, 'origin') !== new URL(siteOriginForEvent(event)).origin) {
    throw createError({ statusCode: 403, message: 'Request origin not allowed' })
  }
}

export async function createWebSessionForUser(userId: string): Promise<{
  sessionToken: string
  expires: Date
}> {
  const sessionToken = randomUUID()
  const expires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)

  await prisma.session.create({
    data: {
      sessionToken,
      userId,
      expires
    }
  })

  return { sessionToken, expires }
}

export function isHttpsRequest(event: H3Event): boolean {
  const proto = String(event.node.req.headers['x-forwarded-proto'] || getRequestURL(event).protocol)
  return proto.includes('https')
}

export function sessionCookieName(secure: boolean): string {
  return secure ? '__Secure-next-auth.session-token' : 'next-auth.session-token'
}

export function siteOriginForEvent(event: H3Event): string {
  const config = useRuntimeConfig()
  const configured = String(config.public.siteUrl || '').replace(/\/$/, '')
  if (configured) return configured
  const requestUrl = getRequestURL(event)
  return `${requestUrl.protocol}//${requestUrl.host}`
}
