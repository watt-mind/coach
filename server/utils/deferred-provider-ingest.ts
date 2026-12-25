import { dispatchTask } from './task-dispatcher'
import { prisma } from './db'
import { FIRST_IMPORT_DAYS } from './sync-range'

/** Providers whose first import starts on its own. */
const INITIAL_INGEST_PROVIDERS = ['intervals', 'strava']

export async function userHasHealthConsent(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { healthConsentAcceptedAt: true }
  })

  return Boolean(user?.healthConsentAcceptedAt)
}

export async function triggerInitialProviderIngest(userId: string, provider: string) {
  const windowDays = INITIAL_INGEST_PROVIDERS.includes(provider)
    ? FIRST_IMPORT_DAYS[provider]
    : undefined
  if (!windowDays) {
    return
  }

  const endDate = new Date().toISOString()
  const startDate = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000).toISOString()
  const taskId = provider === 'intervals' ? 'ingest-intervals' : 'ingest-strava'

  await dispatchTask(
    taskId,
    {
      userId,
      startDate,
      endDate
    },
    {
      concurrencyKey: userId,
      tags: [`user:${userId}`]
    }
  )

  if (provider === 'intervals') {
    await dispatchTask(
      'autodetect-intervals-profile',
      { userId },
      { concurrencyKey: userId, tags: [`user:${userId}`] }
    )
  }
}

export async function triggerDeferredProviderIngests(userId: string) {
  const integrations = await prisma.integration.findMany({
    where: {
      userId,
      provider: { in: INITIAL_INGEST_PROVIDERS }
    },
    select: { provider: true }
  })

  for (const integration of integrations) {
    await triggerInitialProviderIngest(userId, integration.provider)
  }
}
