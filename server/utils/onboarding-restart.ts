import type { H3Event } from 'h3'
import { withActingAdmin } from './audit'
import { auditLogRepository } from './repositories/auditLogRepository'
import { prisma } from './db'

export type OnboardingRestartMode = 'auto' | 'full'

export async function restartOnboarding(
  userId: string,
  mode: OnboardingRestartMode = 'auto',
  event?: H3Event
) {
  await prisma.auditLog.deleteMany({
    where: {
      userId,
      action: { in: ['FIRST_VALUE_VIEWED', 'SETUP_DISMISSED'] }
    }
  })

  // What was connected before, so that a later connection can be told apart
  const integrations = await prisma.integration.findMany({
    where: { userId },
    select: { provider: true }
  })

  await auditLogRepository.log({
    userId,
    action: 'ONBOARDING_RESTARTED',
    metadata: withActingAdmin(
      { mode, source: 'restart_url', providers: integrations.map(({ provider }) => provider) },
      event
    )
  })

  return { success: true as const, mode }
}

export async function getActiveOnboardingRestart(userId: string) {
  return prisma.auditLog.findFirst({
    where: {
      userId,
      action: 'ONBOARDING_RESTARTED'
    },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      createdAt: true,
      metadata: true
    }
  })
}

export async function hasFirstValueViewedSinceRestart(
  userId: string,
  restartCreatedAt: Date | null | undefined
) {
  const firstValueLog = await prisma.auditLog.findFirst({
    where: {
      userId,
      action: 'FIRST_VALUE_VIEWED',
      ...(restartCreatedAt ? { createdAt: { gt: restartCreatedAt } } : {})
    },
    select: { id: true }
  })

  return Boolean(firstValueLog)
}

export async function hasSetupDismissedSinceRestart(
  userId: string,
  restartCreatedAt: Date | null | undefined
) {
  const dismissal = await prisma.auditLog.findFirst({
    where: {
      userId,
      action: 'SETUP_DISMISSED',
      ...(restartCreatedAt ? { createdAt: { gt: restartCreatedAt } } : {})
    },
    select: { id: true }
  })

  return Boolean(dismissal)
}
