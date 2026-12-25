import { describe, expect, it } from 'vitest'
import {
  buildOnboardingSteps,
  deriveCurrentStep,
  deriveInsightState,
  deriveMobileActivation,
  deriveSignupMethod,
  resolveOnboardingPresentation
} from '../../../shared/onboarding-status'

describe('deriveSignupMethod', () => {
  it('uses the first training signup provider on the account', () => {
    expect(deriveSignupMethod(['google'])).toBe('google')
    expect(deriveSignupMethod(['strava'])).toBe('strava')
    expect(deriveSignupMethod(['intervals', 'google'])).toBe('intervals')
  })
})

describe('buildOnboardingSteps', () => {
  it('activates import after a provider connects', () => {
    const steps = buildOnboardingSteps({
      hasIntegration: true,
      hasUsableData: false,
      hasFirstInsight: false,
      activationComplete: false,
      importState: 'importing'
    })

    expect(steps.find((step) => step.id === 'connect_data')?.status).toBe('complete')
    expect(steps.find((step) => step.id === 'import_data')?.status).toBe('active')
    expect(deriveCurrentStep(steps)).toBe('import_data')
  })

  it('marks all steps complete after activation', () => {
    const steps = buildOnboardingSteps({
      hasIntegration: true,
      hasUsableData: true,
      hasFirstInsight: true,
      activationComplete: true,
      importState: 'ready'
    })

    expect(steps.every((step) => step.status === 'complete')).toBe(true)
  })
})

describe('resolveOnboardingPresentation', () => {
  it('shows the full setup hub only before any connection or data exists', () => {
    expect(
      resolveOnboardingPresentation({
        activationComplete: false,
        hasIntegration: false,
        hasAnyData: false,
        connectLater: false
      })
    ).toEqual({
      activationComplete: false,
      showFullSetupHub: true,
      showCompactSetupCard: false
    })
  })

  it('switches to the compact card after connect later', () => {
    expect(
      resolveOnboardingPresentation({
        activationComplete: false,
        hasIntegration: false,
        hasAnyData: false,
        connectLater: true
      }).showFullSetupHub
    ).toBe(false)
  })
})

describe('deriveMobileActivation', () => {
  const base = {
    hasConsent: true,
    hasPrimaryGoal: true,
    hasActivePlan: true,
    hasFirstInsight: true,
    activationComplete: true,
    hasUsableData: false,
    hasIntegration: false,
    connectLater: false
  }

  it('keeps connect step until skip or usable data', () => {
    const result = deriveMobileActivation(base)
    expect(result.softActivated).toBe(true)
    expect(result.fullyActivated).toBe(false)
    expect(result.mobileActivationStep).toBe('connect')
  })

  it('completes wizard after connect later', () => {
    expect(deriveMobileActivation({ ...base, connectLater: true }).mobileActivationStep).toBe(
      'done'
    )
  })

  it('routes to goal when consent exists but no goal', () => {
    expect(
      deriveMobileActivation({ ...base, hasPrimaryGoal: false, hasActivePlan: false })
        .mobileActivationStep
    ).toBe('goal')
  })
})

describe('deriveInsightState', () => {
  const now = new Date('2026-12-25T12:00:00Z')
  const base = {
    hasFirstInsight: false,
    hasUsableData: true,
    isImporting: false,
    hasRecentWorkouts: true,
    aiAllowed: true,
    latestProfile: null,
    now
  }
  const profile = (status: string, minutesAgo: number) => ({
    status,
    createdAt: new Date(now.getTime() - minutesAgo * 60_000)
  })

  it.each([
    ['available', {}],
    ['waiting', { hasUsableData: false }],
    ['waiting', { isImporting: true }],
    ['needs_workouts', { hasRecentWorkouts: false }],
    ['off', { aiAllowed: false }],
    ['running', { latestProfile: profile('QUEUED', 2) }],
    ['failed', { latestProfile: profile('FAILED', 2) }],
    ['failed', { latestProfile: profile('PROCESSING', 45) }],
    ['ready', { hasFirstInsight: true, isImporting: true }]
  ])('is %s for %o', (expected, change) => {
    expect(deriveInsightState({ ...base, ...change })).toBe(expected)
  })
})
