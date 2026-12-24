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
