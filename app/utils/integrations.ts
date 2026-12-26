export type IntegrationStatus = {
  provider: string
  syncStatus?: string | null
}

export function isIntegrationConnected(
  integrations: IntegrationStatus[] | null | undefined,
  provider: string
): boolean {
  const integration = integrations?.find((entry) => entry.provider === provider)
  if (!integration) return false
  return integration.syncStatus !== 'FAILED'
}

/** Google turned the Fitbit API off, so a connection to it stays as it was at the last sync. */
export function isEndedService(provider: string): boolean {
  return provider === 'fitbit'
}

/** Connected integrations that are waiting for a provider's rate limit to clear. */
export function getRateLimitedIntegrations<T extends IntegrationStatus>(
  integrations: T[] | null | undefined
): T[] {
  return (integrations ?? []).filter(
    (entry) => entry.syncStatus === 'RATE_LIMITED' && !isEndedService(entry.provider)
  )
}
