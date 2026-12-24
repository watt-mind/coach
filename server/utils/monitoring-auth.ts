import type { H3Event } from 'h3'
import { secretsMatch } from './secret-compare'

/** `summary` callers may only see the status and timestamp. */
export type MonitoringAccess = 'full' | 'summary'

let warnedAboutMissingSecret = false

/**
 * Authorize a monitoring request.
 *
 * Without `MONITORING_SECRET`, production still answers uptime checks, but only with a summary.
 */
export function getMonitoringAccess(event: H3Event): MonitoringAccess {
  const monitoringSecret = process.env.MONITORING_SECRET
  if (!monitoringSecret) {
    if (process.env.NODE_ENV !== 'production') return 'full'

    if (!warnedAboutMissingSecret) {
      warnedAboutMissingSecret = true
      console.warn('[Monitoring] MONITORING_SECRET is not set: monitoring routes omit all details')
    }
    return 'summary'
  }

  if (
    !secretsMatch(getHeader(event, 'x-monitoring-secret'), monitoringSecret) &&
    !secretsMatch(getQuery(event).secret, monitoringSecret)
  ) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Unauthorized'
    })
  }
  return 'full'
}
