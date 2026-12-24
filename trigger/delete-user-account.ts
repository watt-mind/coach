import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { userBackgroundQueue } from './queues'
import { runDeleteUserAccount } from '../server/utils/services/accountDeletionService'

export const deleteUserAccountTask = task({
  id: 'delete-user-account',
  queue: userBackgroundQueue,
  maxDuration: 600, // 10 minutes for heavy deletion
  // Deletion waits for Stripe, so it has to outlast an outage: about half an hour in total.
  retry: {
    maxAttempts: 12,
    factor: 2,
    minTimeoutInMs: 1000,
    maxTimeoutInMs: 600_000
  },
  run: async (payload: {
    userId: string
    stripeSettled?: boolean
    notificationEmail?: {
      requestedAt: string
      initiatedBy: 'self' | 'admin'
      actorEmail?: string | null
    }
  }) => {
    logger.log('Starting user account deletion via Trigger.dev', { userId: payload.userId })
    return await runDeleteUserAccount(payload)
  }
})
