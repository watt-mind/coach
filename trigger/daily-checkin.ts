import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { userReportsQueue } from './queues'
import {
  runGenerateDailyCheckin,
  type GenerateDailyCheckinPayload
} from '../server/utils/services/checkin-service'
import { BACKGROUND_AI_RETRY } from '../server/utils/task-retry'

export { type GenerateDailyCheckinPayload }

export const generateDailyCheckinTask = task({
  id: 'generate-daily-checkin',
  retry: BACKGROUND_AI_RETRY,
  maxDuration: 300,
  queue: userReportsQueue,
  run: async (payload: GenerateDailyCheckinPayload) => {
    logger.log('Generating daily check-in via Trigger.dev', {
      userId: payload.userId,
      date: payload.date
    })
    return await runGenerateDailyCheckin(payload)
  }
})
