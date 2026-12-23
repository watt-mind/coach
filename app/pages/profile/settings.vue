<template>
  <UDashboardPanel id="profile-settings">
    <template #header>
      <UDashboardNavbar :title="t('settings_title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>

      <UDashboardToolbar>
        <LayoutMobileToolbarTabs
          :items="tabs"
          :active-id="activeTab"
          select-label="Profile settings sections"
          @select="setActiveTab"
        />
      </UDashboardToolbar>
    </template>

    <template #body>
      <div class="flex-1 overflow-y-auto p-0 sm:p-6">
        <div class="max-w-4xl mx-auto space-y-8 px-4 sm:px-0">
          <ProfileMissingProfileFieldsGuide
            v-if="showMissingFieldsGuide"
            :missing-fields="missingFields"
            :dismissible="!arrivedFromCompleteProfile"
            @focus="focusMissingSection"
            @dismiss="dismissMissingFieldsGuide"
          />

          <ProfileBasicSettings
            v-if="activeTab === 'basic'"
            :model-value="profile"
            :email="user?.email || ''"
            :loading="savingProfile"
            :highlight-sections="highlightedSections"
            :focus-section="focusSection"
            :focus-request-id="focusRequestId"
            @update:model-value="handleProfileUpdate"
            @autodetect="handleAutodetect"
            @navigate="(tab) => setActiveTab(tab)"
          />

          <div v-show="activeTab === 'availability'" class="space-y-4">
            <UCard :ui="{ ...profileSettingsCardUi, body: 'p-0 sm:p-0' }">
              <template #header>
                <h3 class="text-lg font-medium leading-6 text-gray-900 dark:text-white">
                  {{ t('availability_header_title') }}
                </h3>
                <p class="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  {{ t('availability_header_desc') }}
                </p>
              </template>

              <SettingsAvailabilitySettings
                v-if="availability"
                :initial-availability="availability"
                :loading="savingAvailability"
                @save="handleAvailabilitySave"
              />
              <div v-else class="p-4 sm:p-6 space-y-4">
                <div
                  v-for="i in 7"
                  :key="i"
                  class="h-48 w-full bg-neutral-50 dark:bg-neutral-900/50 rounded-2xl border border-neutral-200 dark:border-neutral-800 animate-pulse"
                />
              </div>
            </UCard>
          </div>

          <template v-if="activeTab === 'sports'">
            <div class="space-y-4">
              <UAlert
                v-if="showSportOverlapAlert"
                color="warning"
                variant="soft"
                icon="i-heroicons-exclamation-triangle"
                title="Overlapping sport profiles detected"
                :close="{ color: 'warning', variant: 'link', label: 'Dismiss' }"
                @update:open="dismissSportOverlapAlert"
              >
                <template #description>
                  <p>
                    More than one sport-specific profile matches the same activity types:
                    <span class="font-semibold">{{ sportOverlapSummary }}</span
                    >. This can lead to unexpected zone or targeting choices during workout
                    generation and sync.
                  </p>
                </template>
              </UAlert>

              <ProfileSportSettings
                :settings="sportSettings"
                :profile="profile"
                :highlight-sections="highlightedSections"
                :focus-section="focusSection"
                :focus-request-id="focusRequestId"
                @update:settings="updateSportSettings"
                @autodetect="handleAutodetect"
              />
            </div>
          </template>

          <ProfileMeasurementsSettings v-if="activeTab === 'measurements'" />

          <ProfileNutritionSettings
            v-if="activeTab === 'nutrition'"
            :settings="nutritionSettings"
            :profile="profile"
            @update:settings="(val) => (nutritionSettings = val)"
            @navigate="(tab) => setActiveTab(tab)"
            @saved="handleNutritionSaved"
          />

          <ProfilePublicPresenceSettings
            v-if="activeTab === 'public-author'"
            @visibility-changed="(visibility) => (profile.visibility = visibility)"
          />

          <ProfileCommunicationSettings v-if="activeTab === 'communication'" />
        </div>
      </div>
    </template>
  </UDashboardPanel>

  <UModal
    v-model:open="showSportSettingsWarningModal"
    title="Check Sport Settings"
    description="Some sport profiles are missing values that can affect workout target generation."
  >
    <template #body>
      <div class="p-6 space-y-4">
        <UAlert
          color="warning"
          variant="soft"
          icon="i-heroicons-exclamation-triangle"
          title="You can still save these settings"
          description="These are warnings, not blocking errors. Continue editing to fix them now, or save anyway and update them later."
        />

        <div class="space-y-3">
          <div
            v-for="warning in sportSettingsSaveWarnings"
            :key="warning.id"
            class="rounded-xl border border-warning/30 bg-warning/5 p-4"
          >
            <div class="text-sm font-semibold text-gray-900 dark:text-white">
              {{ warning.name }}
            </div>
            <div class="mt-2 space-y-2">
              <p
                v-for="issue in warning.issues"
                :key="issue"
                class="text-sm leading-relaxed text-gray-700 dark:text-gray-300"
              >
                {{ issue }}
              </p>
            </div>
          </div>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          @click="
            () => {
              void dismissSportSettingsWarning()
            }
          "
        >
          Continue Editing
        </UButton>
        <UButton
          color="warning"
          :loading="savingSportSettings"
          @click="
            () => {
              void confirmSaveSportSettings()
            }
          "
        >
          Save Anyway
        </UButton>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { useStorage } from '@vueuse/core'
  import { LBS_TO_KG } from '~/utils/metrics'
  import { applySavedUiLocale, LOCALE_COOKIE_NAME } from '#shared/ui-locale'
  import ProfileBasicSettings from '~/components/profile/BasicSettings.vue'
  import ProfileSportSettings from '~/components/profile/SportSettings.vue'
  import ProfileMissingProfileFieldsGuide from '~/components/profile/MissingProfileFieldsGuide.vue'
  import ProfileNutritionSettings from '~/components/profile/NutritionSettings.vue'
  import ProfileCommunicationSettings from '~/components/profile/CommunicationSettings.vue'
  import ProfileMeasurementsSettings from '~/components/profile/MeasurementsSettings.vue'
  import ProfilePublicPresenceSettings from '~/components/profile/PublicPresenceSettings.vue'
  import { profileSettingsCardUi } from '~/utils/mobile-surface-ui'
  import {
    resolveMissingFieldGuides,
    type MissingProfileSectionId
  } from '~/utils/missing-profile-fields'

  const { t } = useTranslate('profile')
  const { data } = useAuth()
  const user = computed(() => data.value?.user)
  const toast = useToast()
  const userStore = useUserStore()
  const { $tolgee } = useNuxtApp()
  const localeCookie = useCookie(LOCALE_COOKIE_NAME, { maxAge: 60 * 60 * 24 * 365 })
  const { missingFields } = storeToRefs(userStore)

  definePageMeta({
    middleware: 'auth'
  })

  function tr(key: string, fallback: string) {
    if (typeof t.value !== 'function') return fallback
    const translated = t.value(key)
    return translated === key ? fallback : translated
  }

  const tabs = computed(() => [
    {
      id: 'basic',
      label: tr('settings_tabs_basic', 'Basic Settings'),
      icon: 'i-heroicons-user-circle'
    },
    {
      id: 'sports',
      label: tr('settings_tabs_sports', 'Sport Settings'),
      icon: 'i-heroicons-bolt'
    },
    {
      id: 'measurements',
      label: tr('settings_tabs_measurements', 'Measurements'),
      icon: 'i-heroicons-scale'
    },
    {
      id: 'availability',
      label: tr('settings_tabs_availability', 'Availability'),
      icon: 'i-lucide-calendar-clock'
    },
    {
      id: 'nutrition',
      label: tr('settings_tabs_nutrition', 'Nutrition'),
      icon: 'i-heroicons-fire'
    },
    {
      id: 'public-author',
      label: tr('settings_tabs_public_author', 'Public Presence'),
      icon: 'i-heroicons-megaphone'
    },
    {
      id: 'communication',
      label: tr('settings_tabs_communication', 'Communication'),
      icon: 'i-heroicons-envelope'
    }
  ])

  const route = useRoute()
  const router = useRouter()
  const activeTab = ref((route.query.tab as string) || 'basic')
  const focusSection = ref<MissingProfileSectionId | null>(null)
  const focusRequestId = ref(0)
  const highlightedSections = ref<MissingProfileSectionId[]>([])
  const missingFieldsGuideDismissed = ref(false)
  const pendingFocus = ref<{ sectionId: MissingProfileSectionId; tab: 'basic' | 'sports' } | null>(
    null
  )
  const arrivedFromCompleteProfile = computed(() => route.query.complete === '1')

  // Declared before focusMissingSection / watches that read it (avoid TDZ on sports tab).
  const sportSettings = ref<any[]>([])
  const sportSettingsBeforePendingSave = ref<any[] | null>(null)
  const pendingSportSettingsSave = ref<any[] | null>(null)
  const deletedSportSettingIds = ref<string[]>([])
  const sportSettingsSaveWarnings = ref<Array<{ id: string; name: string; issues: string[] }>>([])

  const showMissingFieldsGuide = computed(
    () => missingFields.value.length > 0 && !missingFieldsGuideDismissed.value
  )

  function dismissMissingFieldsGuide() {
    missingFieldsGuideDismissed.value = true
  }

  function focusMissingSection(sectionId: MissingProfileSectionId, tab: 'basic' | 'sports') {
    setActiveTab(tab)

    if (tab === 'sports' && sportSettings.value.length === 0) {
      pendingFocus.value = { sectionId, tab }
      return
    }

    pendingFocus.value = null
    focusSection.value = sectionId
    focusRequestId.value += 1
    highlightedSections.value = [sectionId]

    router.replace({
      query: {
        ...route.query,
        complete: arrivedFromCompleteProfile.value ? '1' : undefined,
        tab: tab === 'basic' ? undefined : tab,
        focus: sectionId
      }
    })
  }

  function initializeMissingFieldFocus() {
    const requestedFocus = route.query.focus as MissingProfileSectionId | undefined
    if (requestedFocus) {
      const guide = resolveMissingFieldGuides(missingFields.value).find(
        (item) => item.guide.sectionId === requestedFocus
      )
      if (guide) {
        focusMissingSection(requestedFocus, guide.guide.tab)
        return
      }
    }

    if (!arrivedFromCompleteProfile.value || missingFields.value.length === 0) return

    const firstGuide = resolveMissingFieldGuides(missingFields.value)[0]
    if (!firstGuide) return

    focusMissingSection(firstGuide.guide.sectionId, firstGuide.guide.tab)
  }

  onMounted(async () => {
    await userStore.fetchProfile(true)
    initializeMissingFieldFocus()
  })

  watch(
    () => route.query.tab,
    (newTab) => {
      if (newTab && tabs.value.some((t) => t.id === newTab)) {
        activeTab.value = newTab as string
      }
    }
  )

  watch(
    () => route.query.focus,
    (newFocus) => {
      if (!newFocus || typeof newFocus !== 'string') return
      const guide = resolveMissingFieldGuides(missingFields.value).find(
        (item) => item.guide.sectionId === newFocus
      )
      if (guide) {
        focusMissingSection(newFocus as MissingProfileSectionId, guide.guide.tab)
      }
    }
  )

  watch(
    () => sportSettings.value.length,
    (length) => {
      if (length > 0 && pendingFocus.value) {
        const { sectionId, tab } = pendingFocus.value
        focusMissingSection(sectionId, tab)
      }
    }
  )

  watch(missingFields, (fields) => {
    if (fields.length === 0) {
      missingFieldsGuideDismissed.value = false
      focusSection.value = null
      highlightedSections.value = []
    }
  })

  watch(activeTab, () => {
    if (!import.meta.client) return
    const activeElement = document.activeElement
    if (activeElement instanceof HTMLElement) {
      activeElement.blur()
    }
  })

  function setActiveTab(tabId: string) {
    if (!tabs.value.some((tab) => tab.id === tabId)) return
    activeTab.value = tabId
    router.replace({
      query: {
        ...route.query,
        tab: tabId === 'basic' ? undefined : tabId
      }
    })
  }

  // Profile Data
  const profile = ref<any>({
    name: user.value?.name || 'Athlete',
    nickname: '',
    language: 'English',
    uiLanguage: 'en',
    weight: 0,
    weightUnits: 'Kilograms',
    height: 0,
    heightUnits: 'cm',
    distanceUnits: 'Kilometers',
    temperatureUnits: 'Celsius',
    visibility: 'Private',
    sex: 'Male',
    dob: '',
    city: '',
    state: '',
    country: '',
    timezone: '',
    weightSourceMode: 'AUTO'
  })

  const dismissedSportOverlapAlerts = useStorage<string[]>('profile:sport-overlap-alerts', [])
  const nutritionSettings = ref<any>(null)
  const savingProfile = ref(false)
  const savingSportSettings = ref(false)
  const showSportSettingsWarningModal = ref(false)

  // Availability Logic
  const { data: availability, refresh: refreshAvailability } = await useFetch('/api/availability')
  const savingAvailability = ref(false)

  async function handleAvailabilitySave(updatedAvailability: any[]) {
    savingAvailability.value = true
    try {
      await $fetch<any, string & {}>('/api/availability', {
        method: 'POST',
        body: { availability: updatedAvailability }
      })
      toast.add({
        title: 'Schedule Saved',
        description: 'Your training availability has been updated',
        color: 'success'
      })
      await refreshAvailability()
    } catch (error: any) {
      toast.add({
        title: 'Error',
        description: error.data?.message || 'Failed to save availability',
        color: 'error'
      })
    } finally {
      savingAvailability.value = false
    }
  }

  // Fetch profile data
  const { data: profileData, refresh: refreshProfile } = await useFetch('/api/profile', {
    key: 'user-profile'
  })

  // Fetch nutrition settings separately for now (or could merge into /api/profile later)
  const { data: nutritionData, refresh: refreshNutrition } = await useFetch(
    '/api/profile/nutrition',
    {
      key: 'user-nutrition-settings'
    }
  )

  async function handleNutritionSaved() {
    await Promise.all([refreshProfile(), refreshNutrition()])
  }

  function snapshotState<T>(value: T): T {
    return JSON.parse(JSON.stringify(toRaw(value)))
  }

  // Forms and the API take weight in the user's unit; page state keeps kg.
  function withWeightInKg(update: any) {
    const units = update.weightUnits || profile.value.weightUnits
    if (!update.weight || units !== 'Pounds') return update
    return { ...update, weight: update.weight * LBS_TO_KG }
  }

  async function handleProfileUpdate(newProfile: any) {
    const payload = snapshotState(newProfile)
    const previousProfile = snapshotState(profile.value)
    Object.assign(profile.value, withWeightInKg(payload))
    savingProfile.value = true

    try {
      const response = await $fetch<any, string & {}>('/api/profile', {
        method: 'PATCH',
        body: payload
      })
      // Before applying the response, so the form reads the new locale
      await applySavedUiLocale(payload.uiLanguage, {
        cookie: localeCookie,
        changeLanguage: (locale) => $tolgee?.changeLanguage(locale).catch(console.warn)
      })
      applyServerProfile(response)

      await userStore.fetchProfile(true)

      toast.add({
        title: 'Profile Updated',
        description: 'Your settings have been saved.',
        color: 'success'
      })
    } catch (error: any) {
      profile.value = previousProfile

      console.error('Profile update failed:', {
        status: error.statusCode,
        statusText: error.statusMessage,
        data: error.data,
        payload
      })

      const errorMessage =
        error.data?.statusMessage || error.message || 'Failed to save profile settings.'
      const validationErrors = error.data?.data
        ?.map((e: any) => `${e.path.join('.')}: ${e.message}`)
        .join(', ')

      toast.add({
        title: 'Update Failed',
        description: validationErrors ? `Invalid input: ${validationErrors}` : errorMessage,
        color: 'error'
      })
    } finally {
      savingProfile.value = false
    }
  }

  async function handleAutodetect(updatedProfile: any) {
    if (!updatedProfile) return

    const previousProfile = snapshotState(profile.value)
    const previousSportSettings = snapshotState(sportSettings.value)

    if (updatedProfile.sportSettings) {
      sportSettings.value = updatedProfile.sportSettings
    }

    const updatePayload = { ...updatedProfile }
    Object.assign(profile.value, withWeightInKg(updatePayload))

    try {
      await $fetch<any, string & {}>('/api/profile', {
        method: 'PATCH',
        body: updatePayload
      })

      toast.add({
        title: 'Profile Updated',
        description: 'Your settings and sport-specific zones have been synced.',
        color: 'success'
      })

      await refreshProfile()
      applyServerProfile(profileData.value as any)
    } catch (error: any) {
      profile.value = previousProfile
      sportSettings.value = previousSportSettings

      console.error('Autodetect sync failed:', {
        status: error.statusCode,
        statusText: error.statusMessage,
        data: error.data,
        payload: updatePayload
      })
      toast.add({
        title: 'Update Failed',
        description: 'Failed to save synced settings.',
        color: 'error'
      })
    }
  }

  const profileHydrated = ref(false)

  function applyServerProfile(pData: any) {
    if (!pData?.profile) return
    profile.value = { ...profile.value, ...pData.profile }
    if (pData.profile.sportSettings) {
      sportSettings.value = pData.profile.sportSettings as any[]
    }
  }

  watch(
    profileData,
    (pData) => {
      if (!pData) return
      if (!profileHydrated.value) {
        applyServerProfile(pData as any)
        profileHydrated.value = true
      }
    },
    { immediate: true }
  )

  watch(
    nutritionData,
    (nData) => {
      if (nData && (nData as any).settings) {
        nutritionSettings.value = (nData as any).settings
      }
    },
    { immediate: true }
  )

  const sportOverlapGroups = computed(() => {
    const exactTypeMatches = new Map<string, any[]>()

    for (const setting of sportSettings.value || []) {
      if (setting?.isDefault) continue
      const types = Array.isArray(setting?.types) ? setting.types : []
      for (const type of types) {
        if (!type) continue
        const current = exactTypeMatches.get(type) || []
        current.push(setting)
        exactTypeMatches.set(type, current)
      }
    }

    return Array.from(exactTypeMatches.entries())
      .filter(([, settings]) => settings.length > 1)
      .map(([type, settings]) => ({
        type,
        settings
      }))
  })

  const sportOverlapSignature = computed(() =>
    sportOverlapGroups.value
      .map(
        (group) =>
          `${group.type}:${group.settings
            .map((setting: any) => setting.id || setting.externalId || setting.name)
            .sort()
            .join(',')}`
      )
      .sort()
      .join('|')
  )

  const showSportOverlapAlert = computed(
    () =>
      activeTab.value === 'sports' &&
      sportOverlapGroups.value.length > 0 &&
      !dismissedSportOverlapAlerts.value.includes(sportOverlapSignature.value)
  )

  const sportOverlapSummary = computed(() =>
    sportOverlapGroups.value
      .map((group) => {
        const profileNames = group.settings
          .map((setting: any) => setting.name || 'Unnamed profile')
          .join(', ')
        return `${group.type} (${profileNames})`
      })
      .join('; ')
  )

  function dismissSportOverlapAlert() {
    if (!sportOverlapSignature.value) return
    if (!dismissedSportOverlapAlerts.value.includes(sportOverlapSignature.value)) {
      dismissedSportOverlapAlerts.value = [
        ...dismissedSportOverlapAlerts.value,
        sportOverlapSignature.value
      ]
    }
  }

  function normalizeMetricLabel(metric?: string | null) {
    if (metric === 'pace') return 'pace'
    if (metric === 'power') return 'power'
    if (metric === 'heartRate') return 'heart rate'
    if (metric === 'rpe') return 'RPE'
    return 'target'
  }

  function buildSportSettingsWarnings(updatedSettings: any[]) {
    const warnings = (updatedSettings || [])
      .map((setting: any, index: number) => {
        const issues: string[] = []
        const profileName =
          setting?.name ||
          (Array.isArray(setting?.types) && setting.types.length > 0
            ? setting.types.join(', ')
            : setting?.isDefault
              ? 'Default Profile'
              : `Sport Profile ${index + 1}`)

        const primaryMetric = setting?.targetPolicy?.primaryMetric || null
        const paceMode = setting?.targetFormatPolicy?.pace?.mode || null
        const hrMode = setting?.targetFormatPolicy?.heartRate?.mode || null
        const powerMode = setting?.targetFormatPolicy?.power?.mode || null
        const hasThresholdPace = Number(setting?.thresholdPace || 0) > 0
        const hasPaceZones = Array.isArray(setting?.paceZones) && setting.paceZones.length > 0
        const hasFtp = Number(setting?.ftp || 0) > 0
        const hasPowerZones = Array.isArray(setting?.powerZones) && setting.powerZones.length > 0
        const hasLthr = Number(setting?.lthr || 0) > 0
        const hasMaxHr = Number(setting?.maxHr || 0) > 0
        const hasHrZones = Array.isArray(setting?.hrZones) && setting.hrZones.length > 0

        if (primaryMetric === 'pace' && !hasThresholdPace) {
          issues.push(
            'Primary target metric is pace, but threshold pace is missing. Pace-based generation and zones may be inaccurate.'
          )
        }

        if (
          (primaryMetric === 'pace' || paceMode === 'zone' || paceMode === 'absolutePace') &&
          !hasThresholdPace
        ) {
          issues.push(
            'Pace targets are enabled, but threshold pace is not set. Add a threshold pace if you want reliable pace prescriptions.'
          )
        }

        if ((primaryMetric === 'pace' || paceMode === 'zone') && !hasPaceZones) {
          issues.push(
            'Pace zones are missing. Zone-based pace targets may not behave the way you expect until pace zones are configured.'
          )
        }

        if (primaryMetric === 'power' && !hasFtp) {
          issues.push(
            'Primary target metric is power, but FTP is missing. Power-based workout targets will not be calibrated correctly.'
          )
        }

        if ((primaryMetric === 'power' || powerMode === 'zone') && !hasPowerZones) {
          issues.push(
            'Power zones are missing. If you use zone-based power targets, add FTP or power zones first.'
          )
        }

        if (primaryMetric === 'heartRate' && !hasLthr && !hasMaxHr) {
          issues.push(
            'Primary target metric is heart rate, but both LTHR and max HR are missing. Heart-rate targets will be weak or fallback-based.'
          )
        }

        if (
          (primaryMetric === 'heartRate' || hrMode === 'zone') &&
          !hasHrZones &&
          !hasLthr &&
          !hasMaxHr
        ) {
          issues.push(
            'Heart-rate zones are missing. Add LTHR or max HR if you want reliable HR-based targets.'
          )
        }

        if (primaryMetric && !['pace', 'power', 'heartRate', 'rpe'].includes(primaryMetric)) {
          issues.push(`Primary metric "${normalizeMetricLabel(primaryMetric)}" is not recognized.`)
        }

        if (!issues.length) return null

        return {
          id: String(setting?.id || setting?.externalId || index),
          name: profileName,
          issues
        }
      })
      .filter(Boolean) as Array<{ id: string; name: string; issues: string[] }>

    const overlapGroups = new Map<string, any[]>()
    for (const setting of updatedSettings || []) {
      if (setting?.isDefault) continue
      const types = Array.isArray(setting?.types) ? setting.types : []
      for (const type of types) {
        if (!type) continue
        const current = overlapGroups.get(type) || []
        current.push(setting)
        overlapGroups.set(type, current)
      }
    }

    for (const [type, settings] of overlapGroups.entries()) {
      if (settings.length <= 1) continue
      const names = settings.map((setting: any) => setting?.name || 'Unnamed profile').join(', ')
      const overlapMessage = `${type} is covered by multiple sport profiles (${names}). This can lead to unexpected zone or target-policy selection during generation and sync.`

      for (const setting of settings) {
        const warningId = String(
          setting?.id ||
            setting?.externalId ||
            (Array.isArray(setting?.types) ? setting.types.join(',') : setting?.name || type)
        )
        const existing = warnings.find((warning) => warning.id === warningId)
        if (existing) {
          existing.issues.push(overlapMessage)
          continue
        }

        warnings.push({
          id: warningId,
          name:
            setting?.name ||
            (Array.isArray(setting?.types) && setting.types.length > 0
              ? setting.types.join(', ')
              : 'Sport Profile'),
          issues: [overlapMessage]
        })
      }
    }

    return warnings
  }

  function dismissSportSettingsWarning() {
    if (sportSettingsBeforePendingSave.value) {
      sportSettings.value = sportSettingsBeforePendingSave.value
    }
    pendingSportSettingsSave.value = null
    sportSettingsSaveWarnings.value = []
    sportSettingsBeforePendingSave.value = null
    showSportSettingsWarningModal.value = false
  }

  async function persistSportSettings(updatedSettings: any[]) {
    savingSportSettings.value = true
    // A profile that is back in the list (cancelled or reloaded) is not deleted
    const deletedIds = deletedSportSettingIds.value.filter(
      (id) => !updatedSettings.some((setting: any) => setting.id === id)
    )
    try {
      const response = await $fetch<any, string & {}>('/api/profile', {
        method: 'PATCH',
        body: { sportSettings: updatedSettings, deletedSportSettingIds: deletedIds }
      })
      deletedSportSettingIds.value = []
      // New profiles get their IDs here, so they can be deleted without a reload
      sportSettings.value = response.profile.sportSettings
      await userStore.fetchProfile(true)

      toast.add({
        title: 'Settings Saved',
        description: 'Sport settings updated successfully.',
        color: 'success'
      })
      pendingSportSettingsSave.value = null
      sportSettingsSaveWarnings.value = []
      sportSettingsBeforePendingSave.value = null
      showSportSettingsWarningModal.value = false
    } catch (error: any) {
      console.error('Sport settings update failed:', {
        status: error.statusCode,
        statusText: error.statusMessage,
        data: error.data,
        payload: { sportSettings: updatedSettings }
      })
      toast.add({
        title: 'Update Failed',
        description: 'Failed to save sport settings.',
        color: 'error'
      })
    } finally {
      savingSportSettings.value = false
    }
  }

  async function confirmSaveSportSettings() {
    if (!pendingSportSettingsSave.value) return
    await persistSportSettings(pendingSportSettingsSave.value)
  }

  // Save updated sport settings manually
  async function updateSportSettings(updatedSettings: any[], deletedId?: string) {
    if (deletedId) deletedSportSettingIds.value.push(deletedId)
    sportSettingsBeforePendingSave.value = JSON.parse(JSON.stringify(sportSettings.value))
    sportSettings.value = updatedSettings
    const warnings = buildSportSettingsWarnings(updatedSettings)
    pendingSportSettingsSave.value = updatedSettings

    if (warnings.length > 0) {
      sportSettingsSaveWarnings.value = warnings
      showSportSettingsWarningModal.value = true
      return
    }

    await persistSportSettings(updatedSettings)
  }

  useHead({
    title: 'Profile Settings',
    meta: [
      {
        name: 'description',
        content: 'Manage your personal details, physical metrics, and custom training zones.'
      }
    ]
  })
</script>
