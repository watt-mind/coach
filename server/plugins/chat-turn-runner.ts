import { getChatTurnRunner } from '../utils/chat/turn-runner'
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
    if (import.meta.dev) runner?.stop()
    else await runner?.shutdown()
    if (isRealtimeBusEnabled()) {
      void stopRealtimeSubscription()
    }
  })
})
