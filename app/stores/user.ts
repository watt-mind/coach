import { useIntervalFn, useNow } from '@vueuse/core'
import { defineStore } from 'pinia'
import { toRaw } from 'vue'
import type { SubscriptionTier, SubscriptionStatus } from '@prisma/client'
import { findSportProfile, SPORT_TYPE_GROUPS } from '~~/shared/sport-family'
import { LBS_TO_KG } from '~/utils/metrics'
import {
  CHART_GROUPS,
  FIELD_CHART_GROUPS,
  mergeDashboardSettings
} from '~~/shared/dashboard-settings'
import { showDashboardProgressToast } from '~/utils/dashboard-progress-toast'
import { GENERATION_FAILURE_STATUSES } from '~/utils/generation-outcome'
import {
  isTrialActive as isUserTrialActive,
  keepsAccessAfterTrial,
  resolveEffectiveTier
} from '~~/shared/effective-tier'
interface User {
  id: string
  email: string
  name: string | null
  image: string | null
  stripeCustomerId: string | null
  stripeSubscriptionId: string | null
  subscriptionTier: SubscriptionTier
  subscriptionStatus: SubscriptionStatus
  subscriptionPeriodEnd: Date | null
  nutritionTrackingEnabled?: boolean
  pendingSubscriptionTier: SubscriptionTier | null
  pendingSubscriptionPeriodEnd: Date | null
  trialEndsAt: Date | null
  shareRewardClaimedAt: Date | null
  shareRewardDaysGranted: number | null
  dashboardSettings?: any
  isAdmin?: boolean
  language?: string
  uiLanguage?: string
  entitlements?: UserEntitlements
  coachingRole?: {
    coachedAthletesCount: number
    pendingCoachRequestsCount: number
    ownCoachesCount: number
    isCoachForAnyone: boolean
    isPureAthlete: boolean
  }
  activePromotionalGrant?: {
    tier: SubscriptionTier
    endsAt: string
    campaignSlug: string
    partnerName: string
    campaignName: string
  } | null
}

interface UserEntitlements {
  tier: 'FREE' | 'SUPPORTER' | 'PRO'
  autoSync: boolean
  autoAnalysis: boolean
  aiModel: 'flash' | 'pro'
  priorityProcessing: boolean
  proactivity: boolean
}

export const useUserStore = defineStore('user', () => {
  const user = ref<User | null>(null)
  const profile = ref<any>(null)
  const profileHydratedFromSsr = ref(false)
  const dataSyncStatus = ref<any>(null)
  const missingFields = ref<string[]>([])
  /** Power values such as FTP mean something to this athlete; see shared/power-use.ts. */
  const usesPower = ref(true)
  const loading = ref(false)
  const generating = ref(false)
  const userLoading = ref(false)
  const toast = useToast()
  const { t } = useAppTranslate('dashboard')
  const { serverError } = useAppServerMessage()
  const { refresh: refreshRuns } = useUserRuns()
  const { onTaskCompleted, onTaskFailed } = useUserRunsState()

  // Fetch user data (including subscription)
  async function fetchUser(force = false) {
    if (user.value && !force) return

    userLoading.value = true
    try {
      const fetcher = import.meta.server ? (useRequestFetch() as any) : ($fetch as any)
      const data = await fetcher('/api/user/me')
      user.value = data as User
    } catch (error: any) {
      // Don't log 401 on server to avoid noise if session is just not initialized yet
      if (!(import.meta.server && error.statusCode === 401)) {
        console.error('Error fetching user:', error)
      }
      user.value = null
    } finally {
      userLoading.value = false
    }
  }

  function cloneSerializable<T>(value: T): T {
    return JSON.parse(JSON.stringify(toRaw(value)))
  }

  interface PreferenceSave {
    latest: number
    confirmedAt: number
    confirmed: unknown
    pending: number
    latestFailed: boolean
  }
  let preferenceRequest = 0
  const preferenceSaves = new WeakMap<User, Map<string, PreferenceSave>>()

  async function updateDashboardSettings(settings: any) {
    const owner = user.value
    if (!owner) return
    const previous = owner.dashboardSettings || {}
    const patch = cloneSerializable(settings)
    const request = ++preferenceRequest
    const saves = preferenceSaves.get(owner) ?? new Map<string, PreferenceSave>()
    preferenceSaves.set(owner, saves)

    // Track the same units that mergeDashboardSettings replaces independently.
    const changes = Object.keys(patch)
      .flatMap((key): string[][] => {
        if (!CHART_GROUPS.includes(key) || !patch[key]) return [[key]]
        const charts = Object.keys(patch[key])
        if (!FIELD_CHART_GROUPS.includes(key)) return charts.map((chart) => [key, chart])
        return charts.flatMap((chart) =>
          Object.keys(patch[key][chart] ?? {}).map((field) => [key, chart, field])
        )
      })
      .map((path) => {
        const valueIn = (settings: any) => path.reduce((value, key) => value?.[key], settings)
        const id = path.join(':')
        const value = valueIn(patch)
        const saved = saves.get(id) ?? {
          latest: 0,
          confirmedAt: 0,
          confirmed: valueIn(previous),
          pending: 0,
          latestFailed: false
        }
        saved.latest = request
        saved.latestFailed = false
        saved.pending++
        saves.set(id, saved)
        return { id, path, value, saved }
      })

    owner.dashboardSettings = mergeDashboardSettings(previous, patch)
    let succeeded = false
    try {
      await ($fetch as any)('/api/user/settings', {
        method: 'PATCH',
        body: { dashboardSettings: patch }
      })
      succeeded = true
    } catch (error) {
      console.error('Failed to update settings:', error)
      toast.add({
        title: t('store_save_failed'),
        description: t('store_preferences_save_failed'),
        color: 'error'
      })
      throw error
    } finally {
      for (const { id, path, value, saved } of changes) {
        if (succeeded && request > saved.confirmedAt) {
          saved.confirmed = value
          saved.confirmedAt = request
        }
        if (request === saved.latest) saved.latestFailed = !succeeded
        if (--saved.pending === 0) saves.delete(id)
        if (!saved.latestFailed || owner !== user.value) continue
        // Only a late confirmation can change the rollback of a newer failure.
        if (request !== saved.latest && request !== saved.confirmedAt) continue
        const key = path.at(-1)!
        const current = path
          .slice(0, -1)
          .reduce((settings, part) => settings[part], owner.dashboardSettings)
        if (saved.confirmed === undefined) Reflect.deleteProperty(current, key)
        else current[key] = saved.confirmed
      }
    }
  }

  // Calculate user entitlements based on subscription, trial, and promotional grants
  const entitlements = computed<UserEntitlements | null>(() => {
    if (!user.value) return null

    if (user.value.entitlements) {
      return user.value.entitlements
    }

    const config = useRuntimeConfig()

    // If Stripe is not configured (self-hosted mode), everyone is PRO
    if (!config.public.stripePublishableKey) {
      return {
        tier: 'PRO',
        autoSync: true,
        autoAnalysis: true,
        aiModel: 'pro',
        priorityProcessing: true,
        proactivity: true
      }
    }

    const effectiveTier = resolveEffectiveTier({
      ...user.value,
      promotionalGrantTier: user.value.activePromotionalGrant?.tier
    })

    return {
      tier: effectiveTier,
      autoSync: effectiveTier !== 'FREE',
      autoAnalysis: effectiveTier !== 'FREE',
      aiModel: effectiveTier === 'PRO' ? 'pro' : 'flash',
      priorityProcessing: effectiveTier !== 'FREE',
      proactivity: effectiveTier === 'PRO'
    }
  })

  const trialClock = useNow({ scheduler: (cb) => useIntervalFn(cb, 60_000) })
  const isTrialActive = computed(() =>
    Boolean(user.value && isUserTrialActive({ ...user.value, now: trialClock.value }))
  )

  /** Whether access really ends with the trial: a partner grant can last longer. */
  const losesAccessAfterTrial = computed(
    () =>
      isTrialActive.value &&
      !keepsAccessAfterTrial({
        ...user.value!,
        promotionalGrant: user.value!.activePromotionalGrant
      })
  )

  const trialDaysRemaining = computed(() => {
    if (!user.value?.trialEndsAt || !isTrialActive.value) return 0
    const end = new Date(user.value.trialEndsAt).getTime()
    const now = trialClock.value.getTime()
    return Math.max(0, Math.ceil((end - now) / (1000 * 60 * 60 * 24)))
  })

  // Check if user has a specific entitlement
  function hasEntitlement(feature: keyof Omit<UserEntitlements, 'tier'>): boolean | string {
    return entitlements.value?.[feature] ?? false
  }

  // Check if user has minimum tier
  function hasMinimumTier(minimumTier: 'FREE' | 'SUPPORTER' | 'PRO'): boolean {
    if (!entitlements.value) return false
    const tierHierarchy = { FREE: 0, SUPPORTER: 1, PRO: 2 }
    return tierHierarchy[entitlements.value.tier] >= tierHierarchy[minimumTier]
  }

  async function fetchProfile(force = false) {
    if (profile.value && !force) return

    loading.value = true
    try {
      const fetcher = import.meta.server ? (useRequestFetch() as any) : ($fetch as any)
      const data = await fetcher('/api/profile/dashboard')
      profile.value = data?.profile || null
      profileHydratedFromSsr.value = Boolean(import.meta.server && profile.value)
      dataSyncStatus.value = data?.dataSyncStatus || null
      missingFields.value = data?.missingFields || []
      usesPower.value = data?.usesPower ?? true
    } catch (error: any) {
      if (!(import.meta.server && error.statusCode === 401)) {
        console.error('Error fetching profile:', error)
      }
      // A failed refresh keeps what is shown, unless the session is over.
      if (profile.value && (error?.statusCode ?? error?.status) !== 401) return
      profile.value = null
      dataSyncStatus.value = null
      missingFields.value = []
      usesPower.value = true
    } finally {
      loading.value = false
    }
  }

  // Robust metric helpers that prefer Sport Settings (Default) over legacy Profile fields
  const currentFtp = computed(() => {
    if (!profile.value) return 0
    const defaultSettings = profile.value.sportSettings?.find((s: any) => s.isDefault)
    return defaultSettings?.ftp || profile.value.ftp || 0
  })

  const sportTypeGroups: Record<string, string[]> = {
    ride: SPORT_TYPE_GROUPS.Ride,
    run: SPORT_TYPE_GROUPS.Run,
    swim: ['Swim', 'OpenWaterSwim'],
    ski: ['NordicSki', 'VirtualSki']
  }

  const defaultSportSettings = computed(() => {
    return profile.value?.sportSettings?.find((s: any) => s.isDefault) || null
  })

  function getSportFtp(groupKey: keyof typeof sportTypeGroups): number {
    if (!profile.value?.sportSettings) return 0

    const profiles = profile.value.sportSettings.filter(
      (setting: any) => !setting.isDefault && setting.ftp
    )
    if (groupKey === 'ride') {
      return (
        profiles.find(
          (setting: any) =>
            Array.isArray(setting.types) &&
            setting.types.some((type: string) => SPORT_TYPE_GROUPS.Ride.includes(type))
        )?.ftp || 0
      )
    }
    for (const type of sportTypeGroups[groupKey]!) {
      const match = findSportProfile<any>(profiles, type)
      if (match?.ftp) return match.ftp
    }
    return 0
  }

  const defaultProfileFtp = computed(() => {
    return defaultSportSettings.value?.ftp || profile.value?.ftp || 0
  })

  const rideFtp = computed(() => getSportFtp('ride'))
  const runFtp = computed(() => getSportFtp('run'))
  const swimFtp = computed(() => getSportFtp('swim'))
  const skiFtp = computed(() => getSportFtp('ski'))

  const currentLthr = computed(() => {
    if (!profile.value) return 0
    const defaultSettings = profile.value.sportSettings?.find((s: any) => s.isDefault)
    return defaultSettings?.lthr || profile.value.lthr || 0
  })

  const currentMaxHr = computed(() => {
    if (!profile.value) return 0
    const defaultSettings = profile.value.sportSettings?.find((s: any) => s.isDefault)
    return defaultSettings?.maxHr || profile.value.maxHr || 0
  })

  const currentWeightKg = computed(() => {
    if (!profile.value?.weight) return 0
    // Database is now standardized to KG
    return profile.value.weight
  })

  const displayWeight = computed(() => {
    if (!profile.value?.weight) return 0
    if (profile.value.weightUnits === 'Pounds') {
      return profile.value.weight / LBS_TO_KG
    }
    return profile.value.weight
  })

  const weightUnitLabel = computed(() => {
    return profile.value?.weightUnits === 'Pounds' ? 'lbs' : 'kg'
  })

  const distanceUnitLabel = computed(() => {
    return profile.value?.distanceUnits === 'Miles' ? 'mi' : 'km'
  })

  const temperatureUnitLabel = computed(() => {
    return profile.value?.temperatureUnits === 'Fahrenheit' ? '°F' : '°C'
  })

  const currentWkg = computed(() => {
    const w = currentWeightKg.value
    if (!w || !defaultProfileFtp.value) return 0
    return defaultProfileFtp.value / w
  })

  const currentWPrime = computed(() => {
    if (!profile.value) return 0
    const defaultSettings = profile.value.sportSettings?.find((s: any) => s.isDefault)
    return defaultSettings?.wPrime || profile.value.wPrime || 0
  })

  const currentThresholdPace = computed(() => {
    if (!profile.value) return 0
    const defaultSettings = profile.value.sportSettings?.find((s: any) => s.isDefault)
    return defaultSettings?.thresholdPace || profile.value.thresholdPace || 0
  })

  async function generateProfile() {
    const { trackAthleteProfileGenerate } = useAnalytics()
    trackAthleteProfileGenerate()
    generating.value = true
    try {
      const { reportId } = await ($fetch as any)('/api/profile/generate', { method: 'POST' })
      refreshRuns()

      showDashboardProgressToast(
        toast,
        {
          title: t('store_profile_started'),
          description: t('store_profile_started_desc'),
          color: 'success',
          icon: 'i-ph-check-circle-bold'
        },
        'user.profile.start'
      )
      return reportId as string
    } catch (error: any) {
      generating.value = false

      if (error.statusCode === 429 || error.status === 429) {
        const { showQuotaPaywall } = useQuotaPaywall()
        await showQuotaPaywall({
          operation: 'athlete_profile_generation',
          reason: 'quota_exceeded'
        })
        return
      }

      toast.add({
        title: t('daily_checkin_generation_failed'),
        description: serverError(error) || t('store_profile_failed_desc'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    }
  }

  // Update specific metrics (FTP, LTHR, etc.)
  async function updateUserMetrics(
    metrics: {
      ftp?: number | null
      lthr?: number | null
      maxHr?: number | null
      weight?: number | null
    },
    sportType?: string
  ) {
    loading.value = true
    try {
      await ($fetch as any)('/api/profile', {
        method: 'PATCH',
        body: { ...metrics, sportType }
      })
      await fetchProfile(true)
      toast.add({
        title: t('store_metrics_updated'),
        description: t('store_metrics_updated_desc'),
        color: 'success',
        icon: 'i-ph-check-circle-bold'
      })
      return true
    } catch (error: any) {
      toast.add({
        title: t('store_update_failed'),
        description: serverError(error) || t('store_metrics_failed_desc'),
        color: 'error'
      })
      return false
    } finally {
      loading.value = false
    }
  }

  // Listen for completion
  onTaskCompleted('generate-athlete-profile', async (run) => {
    await fetchProfile(true)
    generating.value = false

    const output = run.output as any
    if (run.resultUnknown || output?.skipped) return
    if (output?.success === false) {
      if (output.reason === 'QUOTA_EXCEEDED') {
        const { showQuotaPaywall } = useQuotaPaywall()
        await showQuotaPaywall({
          operation: 'athlete_profile_generation',
          reason: 'quota_exceeded'
        })
      } else {
        toast.add({
          title: t('daily_checkin_generation_failed'),
          description: output.error || t('store_profile_failed_desc'),
          color: 'error'
        })
      }
      return
    }

    showDashboardProgressToast(
      toast,
      {
        title: t('store_profile_ready'),
        description: t('store_profile_ready_desc'),
        color: 'success',
        icon: 'i-ph-seal-check-bold',
        duration: 2500
      },
      'user.profile.complete'
    )
  })

  onTaskFailed(
    'generate-athlete-profile',
    async (run) => {
      generating.value = false
      if (run.status === 'CANCELED') return
      toast.add({
        title: t('daily_checkin_generation_failed'),
        description: run.error?.message || t('store_profile_failed_desc'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    },
    { statuses: GENERATION_FAILURE_STATUSES }
  )

  return {
    user,
    profile,
    profileHydratedFromSsr,
    currentFtp,
    defaultProfileFtp,
    rideFtp,
    runFtp,
    swimFtp,
    skiFtp,
    currentLthr,
    currentMaxHr,
    currentWeightKg,
    displayWeight,
    weightUnitLabel,
    distanceUnitLabel,
    temperatureUnitLabel,
    currentWkg,
    currentWPrime,
    currentThresholdPace,
    loading,
    generating,
    userLoading,
    entitlements,
    isTrialActive,
    losesAccessAfterTrial,
    trialDaysRemaining,
    dataSyncStatus,
    missingFields,
    usesPower,
    fetchUser,
    updateDashboardSettings,
    fetchProfile,
    generateProfile,
    updateUserMetrics,
    hasEntitlement,
    hasMinimumTier
  }
})
