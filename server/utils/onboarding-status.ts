import { isDeveloperAccount } from './developer-account'
import {
  buildOnboardingSteps,
  deriveCurrentStep,
  deriveInsightState,
  deriveMobileActivation,
  deriveSignupMethod,
  resolveOnboardingPresentation,
  type ImportState,
  type OnboardingStatus
} from '../../shared/onboarding-status'
import { LOGGED_INTAKE_WHERE } from '../../shared/nutrition-intake'
import { prisma } from './db'
import { activityRecommendationRepository } from './repositories/activityRecommendationRepository'
import { nutritionRepository } from './repositories/nutritionRepository'
import { wellnessRepository } from './repositories/wellnessRepository'
import { workoutRepository } from './repositories/workoutRepository'
import { getStartOfDaysAgoUTC, getUserLocalDate, getUserTimezone } from './date'
import { allowsAutomaticAi } from './ai-consent'
import { GARMIN_HISTORY_NOT_SHARED_MESSAGE } from '../../shared/garmin'
import { isProviderActivelySyncing, PROVIDER_INGEST_TASKS } from './integration-sync-guard'
import { isTaskRunningForUser } from './task-dispatcher'
import { sortGoalsByPriority } from './goal-priority'
import {
  getActiveOnboardingRestart,
  hasFirstValueViewedSinceRestart,
  hasSetupDismissedSinceRestart
} from './onboarding-restart'

const DATA_PROVIDERS = new Set([
  'intervals',
  'strava',
  'whoop',
  'garmin',
  'wahoo',
  'polar',
  'oura',
  'withings',
  'yazio',
  'hevy',
  'liftosaur',
  'rouvy',
  'ultrahuman'
])

const MINUTE_MS = 60 * 1000
/** How long to wait for the first record of the history that Garmin sends after connecting. */
const GARMIN_FIRST_RECORD_MS = 30 * MINUTE_MS
/** The records come one by one, so the first ones are not the whole history yet. */
const GARMIN_HISTORY_MS = 10 * MINUTE_MS

function isWaitingForGarmin(
  integration: { provider: string; errorMessage: string | null; settings: unknown },
  hasWorkouts: boolean
) {
  const connectedAt = (integration.settings as { connectedAt?: unknown } | null)?.connectedAt
  if (integration.provider !== 'garmin' || typeof connectedAt !== 'string') return false
  if (integration.errorMessage === GARMIN_HISTORY_NOT_SHARED_MESSAGE) return false
  const age = Date.now() - new Date(connectedAt).getTime()
  return age < (hasWorkouts ? GARMIN_HISTORY_MS : GARMIN_FIRST_RECORD_MS)
}

/** Jobs that bring data in without one service being marked as syncing, such as Wahoo's files. */
async function isOtherImportRunning(userId: string) {
  try {
    const running = await Promise.all([
      isTaskRunningForUser('ingest-all', userId),
      isTaskRunningForUser('ingest-fit-file', userId)
    ])
    return running.includes(true)
  } catch (error) {
    console.warn('[Onboarding] Could not look up running imports:', error)
    return false
  }
}

function deriveImportState(input: {
  hasIntegration: boolean
  hasUsableData: boolean
  failedProviders: string[]
  importingProviders: string[]
}): { importState: ImportState; importErrorMessage: string | null } {
  if (input.failedProviders.length > 0 && !input.hasUsableData) {
    return {
      importState: 'failed',
      importErrorMessage: `Sync failed for ${input.failedProviders.join(', ')}`
    }
  }

  if (!input.hasIntegration) {
    return { importState: 'idle', importErrorMessage: null }
  }

  if (input.hasUsableData) {
    return { importState: 'ready', importErrorMessage: null }
  }

  if (input.importingProviders.length > 0) {
    return { importState: 'importing', importErrorMessage: null }
  }

  return { importState: 'empty', importErrorMessage: null }
}

function derivePrimaryProvider(
  signupMethod: OnboardingStatus['signupMethod'],
  connectedProviders: string[]
): string | null {
  if (connectedProviders.length > 0) {
    return connectedProviders[0] ?? null
  }

  if (signupMethod === 'strava' || signupMethod === 'intervals') {
    return signupMethod
  }

  return 'intervals'
}

export async function resolveOnboardingStatus(
  userId: string,
  options: { connectLater?: boolean } = {}
): Promise<OnboardingStatus> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      currentFitnessScore: true,
      aiConsentGranted: true,
      termsAcceptedAt: true,
      healthConsentAcceptedAt: true,
      developerStatementAcceptedAt: true,
      accounts: {
        select: { provider: true },
        orderBy: { createdAt: 'asc' }
      },
      integrations: {
        select: {
          provider: true,
          syncStatus: true,
          errorMessage: true,
          settings: true
        }
      }
    }
  })

  if (!user) {
    throw createError({ statusCode: 404, message: 'User not found' })
  }

  const timezone = await getUserTimezone(userId)
  const today = getUserLocalDate(timezone)

  const [
    workoutCount,
    wellnessCount,
    nutritionCount,
    reportCount,
    recentWorkoutCount,
    latestProfile,
    completedProfile,
    completedRecommendation,
    restartLog,
    goals,
    activePlan
  ] = await Promise.all([
    workoutRepository.count(userId),
    wellnessRepository.count(userId),
    // Every night and every look at the fueling card adds an empty day. Only a logged one is data.
    nutritionRepository.count(userId, { where: LOGGED_INTAKE_WHERE }),
    prisma.report.count({
      where: {
        userId,
        status: 'COMPLETED'
      }
    }),
    // The window that the athlete profile describes
    workoutRepository.count(userId, { startDate: getStartOfDaysAgoUTC(timezone, 29) }),
    prisma.report.findFirst({
      where: { userId, type: 'ATHLETE_PROFILE' },
      orderBy: { createdAt: 'desc' },
      select: { status: true, createdAt: true }
    }),
    prisma.report.findFirst({
      where: { userId, type: 'ATHLETE_PROFILE', status: 'COMPLETED' },
      select: { id: true }
    }),
    activityRecommendationRepository.findCompletedToday(userId, today),
    getActiveOnboardingRestart(userId),
    prisma.goal.findMany({
      where: {
        userId,
        status: { not: 'ARCHIVED' }
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true, priority: true }
    }),
    prisma.trainingPlan.findFirst({
      where: {
        userId,
        status: 'ACTIVE',
        isTemplate: false
      },
      orderBy: { updatedAt: 'desc' },
      select: { id: true }
    })
  ])

  const [firstValueViewed, setupDismissed] = await Promise.all([
    hasFirstValueViewedSinceRestart(userId, restartLog?.createdAt),
    hasSetupDismissedSinceRestart(userId, restartLog?.createdAt)
  ])
  // Either one puts the setup away. Only a viewed insight counts as one.
  // A developer account has nothing to connect.
  const activationComplete = firstValueViewed || setupDismissed || isDeveloperAccount(user)

  const accountProviders = user.accounts.map((account) => account.provider)
  const signupMethod = deriveSignupMethod(accountProviders)

  const connectedProviders = user.integrations
    .map((integration) => integration.provider)
    .filter((provider) => DATA_PROVIDERS.has(provider))

  const hasIntegration = connectedProviders.length > 0
  const hasAnyData = workoutCount > 0 || wellnessCount > 0 || nutritionCount > 0
  const hasUsableData = workoutCount > 0 || wellnessCount > 0
  const hasFirstInsight = Boolean(
    completedRecommendation ||
    reportCount > 0 ||
    (user.currentFitnessScore !== null && user.currentFitnessScore !== undefined) ||
    firstValueViewed
  )

  const hasConsent = Boolean(user.termsAcceptedAt && user.healthConsentAcceptedAt)
  const primaryGoal = sortGoalsByPriority(goals)[0]
  const hasPrimaryGoal = Boolean(primaryGoal)
  const hasActivePlan = Boolean(activePlan)

  // During the setup, a failed import may be about to run again. One that is over the limit of the
  // service has been put off, by up to hours, so workouts from elsewhere don't wait for it.
  const pendingStatuses = activationComplete
    ? ['SYNCING']
    : ['SYNCING', 'FAILED', ...(workoutCount > 0 ? [] : ['RATE_LIMITED'])]
  const syncing = user.integrations.filter(
    ({ provider, syncStatus }) =>
      DATA_PROVIDERS.has(provider) && pendingStatuses.includes(syncStatus ?? '')
  )
  // A job that was lost leaves its status behind, and setup would wait for it forever.
  const queuedCandidates = user.integrations.filter(
    (i) => i.syncStatus === 'SUCCESS' && PROVIDER_INGEST_TASKS[i.provider]
  )
  const [isJobRunning, otherImportRunning, queued] = activationComplete
    ? ([syncing.map(() => true), false, []] as const)
    : await Promise.all([
        Promise.all(syncing.map(({ provider }) => isProviderActivelySyncing(userId, provider))),
        isOtherImportRunning(userId),
        Promise.all(
          queuedCandidates.map((i) =>
            isTaskRunningForUser(PROVIDER_INGEST_TASKS[i.provider]!, userId).catch(() => false)
          )
        )
      ])
  const lost = syncing.filter((_, index) => !isJobRunning[index])

  const failedProviders = user.integrations
    .filter(
      (integration) =>
        DATA_PROVIDERS.has(integration.provider) &&
        (lost.includes(integration) ||
          (integration.syncStatus === 'FAILED' && !syncing.includes(integration)))
    )
    .map((integration) => integration.provider)

  const importingProviders = user.integrations
    .filter(
      (integration) =>
        queued[queuedCandidates.indexOf(integration)] ||
        (syncing.includes(integration) && !lost.includes(integration)) ||
        (!activationComplete && isWaitingForGarmin(integration, workoutCount > 0))
    )
    .map((integration) => integration.provider)
  const isImporting = importingProviders.length > 0 || otherImportRunning

  const { importState, importErrorMessage } = deriveImportState({
    hasIntegration,
    hasUsableData,
    failedProviders,
    importingProviders
  })

  const steps = buildOnboardingSteps({
    hasIntegration,
    hasUsableData,
    hasFirstInsight,
    activationComplete: firstValueViewed,
    importState
  })

  const currentStep = deriveCurrentStep(steps)
  const insightState = deriveInsightState({
    hasFirstInsight,
    hasUsableData,
    isImporting,
    hasRecentWorkouts: recentWorkoutCount > 0,
    aiAllowed: allowsAutomaticAi(user),
    latestProfile
  })
  const primaryProvider = derivePrimaryProvider(signupMethod, connectedProviders)

  // A weekly report alone is an insight too, and then it is the one to open.
  let insightPath: string | null = completedProfile ? '/profile/athlete' : null
  if (!insightPath && !completedRecommendation && reportCount > 0) {
    const report = await prisma.report.findFirst({
      where: { userId, status: 'COMPLETED' },
      orderBy: { createdAt: 'desc' },
      select: { id: true }
    })
    if (report) insightPath = `/report/${report.id}`
  }

  let presentation = resolveOnboardingPresentation({
    activationComplete,
    hasIntegration,
    // Whoever has a plan wants to see it on Today, not the setup page.
    hasAnyData: hasAnyData || hasActivePlan,
    connectLater: options.connectLater ?? false
  })

  if (restartLog && !activationComplete) {
    const restart = restartLog.metadata as { mode?: string; providers?: string[] } | null
    // A full restart shows the setup page until the athlete moves on from it.
    const { providers } = restart ?? {}
    const hasMovedOn =
      options.connectLater ||
      (providers && connectedProviders.some((provider) => !providers.includes(provider)))
    if (restart?.mode === 'full' && !hasMovedOn) {
      presentation = {
        activationComplete: false,
        showFullSetupHub: true,
        showCompactSetupCard: false
      }
    }
  }

  const mobile = deriveMobileActivation({
    hasConsent,
    hasPrimaryGoal,
    hasActivePlan,
    hasFirstInsight,
    activationComplete: firstValueViewed,
    hasUsableData,
    hasIntegration,
    connectLater: options.connectLater ?? false
  })

  return {
    signupMethod,
    currentStep,
    steps,
    importState,
    connectedProviders,
    hasIntegration,
    hasAnyData,
    hasUsableData,
    hasFirstInsight,
    insightState,
    hasAthleteProfile: Boolean(completedProfile),
    insightPath,
    failedProviders,
    isImporting,
    activationComplete: presentation.activationComplete,
    showFullSetupHub: presentation.showFullSetupHub,
    showCompactSetupCard: presentation.showCompactSetupCard,
    primaryProvider,
    workoutCount,
    wellnessCount,
    nutritionCount,
    importErrorMessage,
    hasConsent,
    hasPrimaryGoal,
    hasActivePlan,
    softActivated: mobile.softActivated,
    fullyActivated: mobile.fullyActivated,
    mobileActivationStep: mobile.mobileActivationStep,
    primaryGoalId: primaryGoal?.id ?? null,
    activePlanId: activePlan?.id ?? null
  }
}
