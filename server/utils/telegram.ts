import { ofetch } from 'ofetch'

/** Telegram refuses longer messages. */
const MAX_MESSAGE_LENGTH = 4096

/** Cuts a text at paragraphs, lines or words, in this order of preference. */
export function splitTelegramText(text: string, limit = MAX_MESSAGE_LENGTH): string[] {
  const parts: string[] = []
  let rest = text
  while (rest.length > limit) {
    const window = rest.slice(0, limit + 1)
    // A cut in the first half would leave a needlessly short part.
    const cut = ['\n\n', '\n', ' ']
      .map((separator) => window.lastIndexOf(separator))
      .find((index) => index > limit / 2)
    // Without a gap, at least a character that takes two units stays whole.
    const end = cut ?? (/[\uD800-\uDBFF]/.test(rest[limit - 1]!) ? limit - 1 : limit)
    const part = rest.slice(0, end).trimEnd()
    if (part) parts.push(part)
    rest = rest.slice(end).replace(cut === undefined ? '' : /^\s+/, '')
  }
  if (rest.trim()) parts.push(rest)
  return parts
}

/** Sends a text, a long one as several messages in order. */
export const sendTelegramMessage = async (
  chatId: string | number,
  text: string,
  parseMode?: 'Markdown' | 'HTML'
) => {
  const token = process.env.TELEGRAM_BOT_TOKEN
  if (!token) {
    throw new Error('TELEGRAM_BOT_TOKEN not set')
  }

  for (const part of splitTelegramText(text)) await sendPart(token, chatId, part, parseMode)
}

async function sendPart(
  token: string,
  chatId: string | number,
  text: string,
  parseMode?: 'Markdown' | 'HTML'
) {
  const url = `https://api.telegram.org/bot${token}/sendMessage`

  for (let attempt = 1; ; attempt++) {
    let failure: string
    try {
      await ofetch(url, {
        method: 'POST',
        retry: 0,
        timeout: 15000,
        body: {
          chat_id: chatId,
          text: text,
          parse_mode: parseMode
        }
      })
      return
    } catch (error: any) {
      const status = error.statusCode
      // A transport timeout can hide a successful send. Only retry an explicit rejection.
      const wait = Number(error.data?.parameters?.retry_after ?? attempt)
      if (
        attempt < 3 &&
        error.data?.ok === false &&
        (status === 429 || status >= 500) &&
        wait >= 0 &&
        wait <= 30
      ) {
        await new Promise((resolve) => setTimeout(resolve, wait * 1000))
        continue
      }
      const description = error.data?.description ?? error.name
      console.error('[Telegram] Send failed:', { status, description })
      failure = `Telegram send failed (${status ?? 'no response'}): ${description}`
    }
    // Thrown outside the catch so that the request error does not travel with it.
    throw new Error(failure)
  }
}

export const sendTelegramAction = async (chatId: string | number, action: string = 'typing') => {
  const token = process.env.TELEGRAM_BOT_TOKEN
  if (!token) return

  const url = `https://api.telegram.org/bot${token}/sendChatAction`
  try {
    await ofetch(url, {
      method: 'POST',
      body: {
        chat_id: chatId,
        action
      }
    })
  } catch (error) {
    // Ignore action errors
  }
}
