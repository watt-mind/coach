import { useTranslate } from '@tolgee/vue'
import { SERVER_MESSAGES, findServerMessage } from '../../shared/server-messages'
import { isGenericZodMessage } from '../utils/zod-messages'

/** `$fetch` puts the response body on `data`; the chat transport puts it, as text, in `message`. */
function responseBody(error: any) {
  if (error?.data && typeof error.data === 'object') return error.data
  if (typeof error?.message !== 'string' || !error.message.startsWith('{')) return null
  try {
    return JSON.parse(error.message)
  } catch {
    return null
  }
}

type Translate = (key: string, params?: Record<string, string | number>) => string

function serverMessages(t: Translate) {
  function serverText(text: string) {
    const match = findServerMessage(text)
    return match ? t(match.code, match.params) : text
  }

  /** The server's reason for a failed request, or undefined when it gave none. */
  function serverError(error: unknown): string | undefined {
    const body = responseBody(error)
    const code = body?.data?.code
    if (code && Object.hasOwn(SERVER_MESSAGES, code)) return t(code, body.data.params)

    const message = body?.message || body?.statusMessage
    // "Server Error" is what Nitro sends instead of an unexpected error's message.
    if (!message || message === 'Server Error') return undefined
    // Validation issues, as a JSON list or in a schema's own words, are no reason a person can read.
    if (/^\[\s*\{/.test(message) || isGenericZodMessage(message)) return undefined
    return serverText(message)
  }

  /**
   * Like `serverError`, but also gives the text of an error the app threw itself. Never the
   * request line of a failed request, such as `[GET] "/api/x": 500 Server Error`.
   */
  function errorText(error: unknown): string | undefined {
    const reason = serverError(error)
    if (reason) return reason
    const message = (error as { message?: unknown } | null | undefined)?.message
    if (typeof message !== 'string' || !message || /^\[[A-Z]+\] "/.test(message)) return undefined
    return message.startsWith('{') ? undefined : message
  }

  return { serverError, errorText, serverText }
}

/** Translates the English texts the server writes; unknown texts are shown as they came. */
export function useServerMessage() {
  const { t } = useTranslate('server-errors')
  return serverMessages((key, params) => t.value(key, params))
}

/** The same for stores and other code that runs outside a component's setup. */
export function useAppServerMessage() {
  return serverMessages(useAppTranslate('server-errors').t)
}
