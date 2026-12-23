import { secretsMatch } from './secret-compare'

export function isValidIntervalsWebhookSecret(received: unknown): boolean {
  return secretsMatch(received, process.env.INTERVALS_WEBHOOK_SECRET ?? '')
}
