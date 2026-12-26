import { task } from '@trigger.dev/sdk/v3'
import { answerNextTelegramMessage } from '../server/utils/telegram-coach'

export const telegramReplyTask = task({
  id: 'telegram-reply',
  queue: { name: 'telegram-reply', concurrencyLimit: 1 },
  run: async ({ chatId }: { chatId: string }, context) => answerNextTelegramMessage(chatId, context)
})
