import { getChatTurnRunner } from '../utils/chat/turn-runner'
import { closeDb } from '../utils/db'
import { closeQueues } from '../utils/queue'
import {
  isRealtimeBusEnabled,
  startRealtimeSubscription,
  stopRealtimeSubscription
} from '../utils/realtime-bus'
import { sendToUserLocal } from '../utils/ws-state'

export default defineNitroPlugin((nitroApp) => {
  if (process.env.NITRO_BUILD || import.meta.prerender) {
    return
  }

  const runnerEnabled = process.env.CHAT_TURN_RUNNER_ENABLED !== 'false'
  const runner = runnerEnabled ? getChatTurnRunner() : null

  if (runnerEnabled) {
    runner?.start()
  }
  if (isRealtimeBusEnabled()) {
    void startRealtimeSubscription(({ userId, data }) => {
      sendToUserLocal(userId, data)
    })
  }

  // Nitro calls `close` only once all connections have ended, which can use up the time limit.
  if (!import.meta.dev) process.once('SIGTERM', () => void runner?.shutdown())

  nitroApp.hooks.hookOnce('close', async () => {
    // Wait for running chat turns to finish or hand over before closing downstream connections.
    try {
      if (import.meta.dev) runner?.stop()
      else await runner?.shutdown()
    } finally {
      if (isRealtimeBusEnabled()) {
        await stopRealtimeSubscription().catch((error) => {
          console.error('[Shutdown] Failed to stop realtime subscription:', error)
        })
      }

      await closeQueues().catch((error) => {
        console.error('[Shutdown] Failed to close queues:', error)
      })

      if (!import.meta.dev) {
        await closeDb().catch((error) => {
          console.error('[Shutdown] Failed to close database pool:', error)
        })
      }
    }
  })
})
