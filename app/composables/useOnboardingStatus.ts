import type { OnboardingStatus } from '#shared/onboarding-status'

const CONNECT_LATER_KEY = 'cw-onboarding-connect-later'

/** The next athlete on this browser, or a restarted setup, starts with the setup page again. */
export function forgetConnectLater() {
  if (import.meta.client) document.cookie = `${CONNECT_LATER_KEY}=; path=/; max-age=0`
}

export function useOnboardingStatus() {
  const status = useState<OnboardingStatus | null>('onboarding-status', () => null)
  const isLoading = useState('onboarding-status-loading', () => false)
  const connectLater = useCookie<boolean>(CONNECT_LATER_KEY, {
    default: () => false,
    maxAge: 60 * 60 * 24 * 365
  })

  async function refresh() {
    // Today shows a skeleton while this is set, so a later look must not blank the page.
    isLoading.value = status.value === null
    try {
      status.value = (await ($fetch as any)('/api/user/onboarding-status', {
        query: connectLater.value ? { connectLater: '1' } : undefined
      })) as OnboardingStatus
    } catch (error) {
      console.error('Failed to fetch onboarding status:', error)
    } finally {
      isLoading.value = false
    }
  }

  function deferConnection() {
    connectLater.value = true
    return refresh()
  }

  async function completeActivation(valueType = 'dashboard_insight') {
    await ($fetch as any)('/api/user/onboarding/complete', {
      method: 'POST',
      body: { valueType }
    })
    connectLater.value = false
    await refresh()
  }

  async function startFirstInsight(retry = false) {
    await ($fetch as any)('/api/user/onboarding/first-insight', {
      method: 'POST',
      body: { retry }
    })
    await refresh()
  }

  /** Whoever connects their first app goes on with the setup, others go back to their apps. */
  async function pageAfterConnecting() {
    await refresh()
    const isSettingUp =
      status.value && !status.value.activationComplete && status.value.connectedProviders.length < 2
    return isSettingUp ? '/dashboard' : '/settings/apps'
  }

  const activationComplete = computed(() => status.value?.activationComplete ?? false)
  const showFullSetupHub = computed(() => status.value?.showFullSetupHub ?? false)
  const showCompactSetupCard = computed(() => status.value?.showCompactSetupCard ?? false)
  const hasUsableData = computed(() => status.value?.hasUsableData ?? false)

  return {
    status,
    isLoading,
    connectLater,
    activationComplete,
    showFullSetupHub,
    showCompactSetupCard,
    hasUsableData,
    refresh,
    deferConnection,
    completeActivation,
    startFirstInsight,
    pageAfterConnecting
  }
}
