import { createHash } from 'node:crypto'
import {
  deleteCookie,
  getCookie,
  getResponseHeader,
  readBody,
  removeResponseHeader,
  setCookie,
  setResponseHeader
} from 'h3'
import type { H3Event } from 'h3'
import { isHttpsRequest } from './app-web-handoff'

const SESSION_COOKIE_NAMES = ['__Secure-next-auth.session-token', 'next-auth.session-token']
/** One name for every environment. An older cookie with the `__Secure-` prefix is not read any more. */
export const CALLBACK_COOKIE_NAME = 'next-auth.callback-url'
const LINK_INTENT_COOKIE_NAME = 'coachwatts.link-login'
const SESSION_SENT_COOKIE_NAME = 'coachwatts.session-sent'

function readSessionToken(event: H3Event): string | undefined {
  for (const name of SESSION_COOKIE_NAMES) {
    const token = getCookie(event, name)
    if (token) return token
  }
  return undefined
}

const fingerprint = (sessionToken: string) =>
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

  setCookie(event, LINK_INTENT_COOKIE_NAME, fingerprint(sessionToken), {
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

/** Whether this sign-in was started from the session the browser still has, to add a login to it. */
export function addsLoginToSession(event: H3Event | null): boolean {
  if (!event) return false
  const sessionToken = readSessionToken(event)
  return Boolean(
    sessionToken && getCookie(event, LINK_INTENT_COOKIE_NAME) === fingerprint(sessionToken)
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
