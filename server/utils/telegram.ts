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
    console.error('TELEGRAM_BOT_TOKEN not set')
    return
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

  let failure: string
  try {
    await ($fetch as any)(url, {
      method: 'POST',
      body: {
        chat_id: chatId,
        text: text,
        parse_mode: parseMode
      }
    })
    return
  } catch (error: any) {
    const status = error.statusCode
    const description = error.data?.description ?? error.name
    console.error('[Telegram] Send failed:', { status, description })
    failure = `Telegram send failed (${status ?? 'no response'}): ${description}`
  }
  // Thrown outside the catch so that the request error does not travel with it.
  throw new Error(failure)
}

export const sendTelegramAction = async (chatId: string | number, action: string = 'typing') => {
  const token = process.env.TELEGRAM_BOT_TOKEN
  if (!token) return

  const url = `https://api.telegram.org/bot${token}/sendChatAction`
  try {
    await ($fetch as any)(url, {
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
