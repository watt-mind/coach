import { getClient, getReplay, replayIntegration } from '@sentry/nuxt'

/** Adds Sentry Replay lazily after consent is granted. */
export function startSentryReplay() {
  const client = getClient()
  if (!client || getReplay()) return
  client.addIntegration(replayIntegration())
}

/** Stops Sentry Replay without flushing buffered frames on consent withdrawal. */
export async function stopSentryReplay() {
  await getReplay()?.stop({ flush: false })
}
