<template>
  <UDashboardPanel id="profile-settings">
    <template #header>
      <UDashboardNavbar :title="t('settings_title')" :ui="{ title: 'hidden!' }">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>

      <UDashboardToolbar>
        <LayoutMobileToolbarTabs
          :items="tabs"
          :active-id="activeTab"
          :select-label="t('settings_page_sections_label')"
          @select="setActiveTab"
        />
      </UDashboardToolbar>
    </template>

    <template #body>
      <div class="w-full max-w-4xl pt-3 sm:pt-5">
        <div class="space-y-6">
          <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
            {{ activeTabLabel }}
          </h1>

          <UAlert
            v-if="route.query.error === 'OAuthAccountNotLinked'"
            role="alert"
            color="error"
            variant="subtle"
            icon="i-ph-warning-circle-bold"
            :description="authT('login.error_login_in_use')"
          />

          <ProfileMissingProfileFieldsGuide
            v-if="showMissingFieldsGuide"
            :missing-fields="missingFields"
            :dismissible="!arrivedFromCompleteProfile"
            @focus="focusMissingSection"
            @dismiss="dismissMissingFieldsGuide"
          />

          <!-- The saved profile replaces the form, so nothing is typed into it meanwhile. -->
          <fieldset v-if="activeTab === 'basic'" :disabled="savingProfile" class="min-w-0">
            <ProfileBasicSettings
              :model-value="profile"
              :email="profile.email || ''"
              :loading="savingProfile"
              :unconfirmed="Object.keys(unconfirmedProfile)"
              :unconfirmed-values="unconfirmedProfile"
              :highlight-sections="highlightedSections"
              :focus-section="focusSection"
              :focus-request-id="focusRequestId"
              @update:model-value="handleProfileUpdate"
              @autodetect="handleAutodetect"
              @navigate="(tab) => setActiveTab(tab)"
            />
          </fieldset>

          <div v-show="activeTab === 'availability'" class="space-y-4">
            <UCard :ui="{ ...profileSettingsCardUi, header: 'pb-4 sm:pb-4', body: 'p-0 sm:p-0' }">
              <template #header>
                <h2 class="text-base font-semibold text-highlighted">
                  {{ t('availability_header_title') }}
                </h2>
                <p class="mt-1 text-sm text-muted">
                  {{ t('availability_header_desc') }}
                </p>
              </template>

              <!-- Saving reloads the schedule, which would replace later edits. -->
              <fieldset v-if="availability" :disabled="savingAvailability" class="min-w-0">
                <SettingsAvailabilitySettings
                  :initial-availability="availability"
                  :loading="savingAvailability"
                  @save="handleAvailabilitySave"
                />
              </fieldset>
              <div v-else-if="availabilityStatus === 'error'" class="p-4 sm:p-6 space-y-3">
                <p class="text-sm text-muted">{{ t('availability_load_failed') }}</p>
                <UButton
                  data-testid="availability-retry"
                  color="neutral"
                  variant="outline"
                  @click="
                    () => {
                      void refreshAvailability()
                    }
                  "
                >
                  {{ $t({ key: 'retry', ns: 'common' }) }}
                </UButton>
              </div>
              <div v-else class="p-4 sm:p-6 space-y-4">
                <div
                  v-for="i in 7"
                  :key="i"
                  class="h-10 w-full bg-muted rounded-lg animate-pulse"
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
                icon="i-ph-warning-bold"
                :title="t('settings_page_overlap_title')"
                :close="{ color: 'warning', variant: 'link' }"
                @update:open="dismissSportOverlapAlert"
              >
                <template #description>
                  <p>
                    {{ t('settings_page_overlap_description', { summary: sportOverlapSummary }) }}
                  </p>
                </template>
              </UAlert>

              <ProfileSportSettings
                ref="sportSettingsForm"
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

          <ProfileMeasurementsSettings
            v-if="activeTab === 'measurements'"
            @changed="refreshWeight"
          />

          <ProfileNutritionSettings
            v-if="activeTab === 'nutrition'"
            :settings="nutritionSettings"
            :profile="profile"
            @update:settings="(val) => (nutritionSettings = val)"
            @navigate="(tab) => setActiveTab(tab)"
            @saved="handleNutritionSaved"
          />

          <ProfilePublicPresenceSettings
            v-if="activeTab === 'public-author' && !coachingStore.isCoachingMode"
            @visibility-changed="(visibility) => (profile.visibility = visibility)"
          />

          <ProfileCommunicationSettings v-if="activeTab === 'communication'" />

          <UCard v-if="activeTab === 'communication'" :ui="profileSettingsCardUi">
            <div class="flex flex-wrap items-center justify-between gap-4">
              <div class="min-w-0 flex-1 basis-60">
                <h2 class="text-base font-semibold text-highlighted">{{ tCookies('settings') }}</h2>
                <p class="mt-1 text-sm text-muted">{{ tCookies('settings_description') }}</p>
              </div>
              <UButton color="neutral" variant="outline" @click="reopenCookieSettings">
                {{ tCookies('change') }}
              </UButton>
            </div>
          </UCard>
        </div>
      </div>
    </template>
  </UDashboardPanel>

  <UModal
    v-model:open="showSportSettingsWarningModal"
    :title="t('settings_page_warning_title')"
    :description="t('settings_page_warning_description')"
  >
    <template #body>
      <div class="space-y-4">
        <UAlert
          color="warning"
          variant="soft"
          icon="i-ph-warning-bold"
          :title="t('settings_page_warning_alert_title')"
          :description="t('settings_page_warning_alert_description')"
        />

        <div class="space-y-3">
          <div
            v-for="warning in sportSettingsSaveWarnings"
            :key="warning.id"
            class="rounded-xl bg-warning/5 p-4"
          >
            <div class="text-sm font-semibold text-highlighted">
              {{ warning.name }}
            </div>
            <div class="mt-2 space-y-2">
              <p
                v-for="issue in warning.issues"
                :key="issue"
                class="text-sm leading-relaxed text-default"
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
          {{ t('settings_page_continue_editing') }}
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
          {{ t('settings_page_save_anyway') }}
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
    mergeSavedSportSettings,
    sportSettingsChanges,
    takeOverSaved
  } from '~/utils/sportSettings'
  import {
    resolveMissingFieldGuides,
    type MissingProfileSectionId
  } from '~/utils/missing-profile-fields'

  const { serverError, errorText } = useServerMessage()

  const { t } = useTranslate('profile')
  const { t: tCookies } = useTranslate('cookies')
  const { reopen: reopenCookieSettings } = useCookieConsent()
  const { t: authT } = useTranslate('auth')
  const { data, getSession } = useAuth()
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

  const coachingStore = useCoachingStore()
  const impersonation = useCookie<{ impersonatedUserId?: string }>('auth.impersonation_meta', {
    readonly: true
  })
  const tabs = computed(() => [
    {
      id: 'basic',
      label: tr('settings_tabs_basic', 'Basic Settings'),
      icon: 'i-ph-user-circle-bold'
    },
    {
      id: 'sports',
      label: tr('settings_tabs_sports', 'Sport Settings'),
      icon: 'i-ph-person-simple-bike-bold'
    },
    {
      id: 'measurements',
      label: tr('settings_tabs_measurements', 'Measurements'),
      icon: 'i-ph-scales-bold'
    },
    {
      id: 'availability',
      label: tr('settings_tabs_availability', 'Availability'),
      icon: 'i-ph-clock-countdown-bold'
    },
    {
      id: 'nutrition',
      label: tr('settings_tabs_nutrition', 'Nutrition'),
      icon: 'i-ph-fire-bold'
    },
    // Only the athlete decides about their public page
    ...(coachingStore.isCoachingMode
      ? []
      : [
          {
            id: 'public-author',
            label: tr('settings_tabs_public_author', 'Public Presence'),
            icon: 'i-ph-megaphone-bold'
          }
        ]),
    {
      id: 'communication',
      label: tr('settings_tabs_communication', 'Communication'),
      icon: 'i-ph-envelope-simple-bold'
    }
  ])

  const route = useRoute()
  const router = useRouter()
  const activeTab = ref((route.query.tab as string) || 'basic')
  const activeTabLabel = computed(
    () => tabs.value.find((tab) => tab.id === activeTab.value)?.label ?? t.value('settings_title')
  )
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
  /** As the server returned them; a save sends only what differs. */
  let loadedSportSettings: any[] = []
  // Sent in a save whose answer never came, per profile ID
  const unconfirmedSportFields = new Map<string, Set<string>>()
  const sportSettingsBeforePendingSave = ref<any[] | null>(null)
  const pendingSportSettingsSave = ref<any[] | null>(null)
  const deletedSportSettingIds = ref<string[]>([])
  const sportSettingsSaveWarnings = ref<Array<{ id: string; name: string; issues: string[] }>>([])

  // Only on the two tabs that hold the missing fields.
  const showMissingFieldsGuide = computed(
    () =>
      missingFields.value.length > 0 &&
      !missingFieldsGuideDismissed.value &&
      ['basic', 'sports'].includes(activeTab.value)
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
  const sportSettingsForm = ref<{ reopenDraft?: () => void } | null>(null)

  // Fetch availability, profile, and nutrition settings in parallel
  const [
    { data: availability, status: availabilityStatus, refresh: refreshAvailability },
    { data: profileData, refresh: refreshProfile },
    { data: nutritionData, refresh: refreshNutrition }
  ] = await Promise.all([
    useFetch('/api/availability'),
    useFetch('/api/profile', {
      key: 'user-profile'
    }),
    useFetch('/api/profile/nutrition', {
      key: 'user-nutrition-settings'
    })
  ])
  const savingAvailability = ref(false)

  async function handleAvailabilitySave(updatedAvailability: any[]) {
    savingAvailability.value = true
    try {
      await $fetch<any, string & {}>('/api/availability', {
        method: 'PATCH',
        body: { availability: updatedAvailability }
      })
      toast.add({
        title: t.value('settings_page_toast_schedule_title'),
        description: t.value('settings_page_toast_schedule_description'),
        color: 'success'
      })
      await refreshAvailability()
    } catch (error: any) {
      toast.add({
        title: t.value('settings_page_toast_error'),
        description: serverError(error) || t.value('settings_page_toast_availability_failed'),
        color: 'error'
      })
    } finally {
      savingAvailability.value = false
    }
  }

  /** A measurement changes the weight in effect, which the other tabs calculate with. */
  async function refreshWeight() {
    await refreshProfile()
    const saved = profileData.value?.profile
    if (!saved) return
    // The measurement replaces a weight that was sent before it
    confirmProfileFields({ weight: saved.weight })
    for (const target of [profile.value, userStore.profile]) {
      if (!target) continue
      target.weight = saved.weight
      target.effectiveWeight = saved.effectiveWeight
      target.effectiveWeightSource = saved.effectiveWeightSource
    }
  }

  async function handleNutritionSaved(nutritionTrackingEnabled: boolean) {
    // The sidebar and the nutrition pages go by the store
    for (const holder of [profile.value, userStore.user, userStore.profile]) {
      if (holder) holder.nutritionTrackingEnabled = nutritionTrackingEnabled
    }
    await Promise.all([refreshProfile(), refreshNutrition()])
  }

  function snapshotState<T>(value: T): T {
    return JSON.parse(JSON.stringify(toRaw(value)))
  }

  // A weight sent in pounds names its unit; page state keeps kg.
  function withWeightInKg(update: any) {
    if (!update.weight || update.weightUnits !== 'Pounds') return update
    return { ...update, weight: update.weight * LBS_TO_KG }
  }

  const isRefusal = (error: any) => error?.statusCode >= 400 && error.statusCode < 500

  // Sent in a save whose answer never came, as sent: a form opened again shows these values
  const unconfirmedProfile = ref<Record<string, unknown>>({})

  function confirmProfileFields(sent: object) {
    const left = Object.entries(unconfirmedProfile.value).filter(([key]) => !(key in sent))
    if (left.length < Object.keys(unconfirmedProfile.value).length) {
      unconfirmedProfile.value = Object.fromEntries(left)
    }
  }

  async function handleProfileUpdate(newProfile: any) {
    const payload = snapshotState(newProfile)
    savingProfile.value = true

    try {
      const response = await $fetch<any, string & {}>('/api/profile', {
        method: 'PATCH',
        body: payload
      })
      confirmProfileFields(payload)
      // Before applying the response, so the form reads the new locale
      // It stays that of the person at the screen while they act as someone else.
      if (!coachingStore.isCoachingMode && !impersonation.value?.impersonatedUserId) {
        await applySavedUiLocale(payload.uiLanguage, {
          cookie: localeCookie,
          changeLanguage: (locale) => $tolgee?.changeLanguage(locale).catch(console.warn)
        })
      }
      // Only once saved: after a failure the form keeps what was typed
      Object.assign(profile.value, withWeightInKg(payload))
      applyServerProfile(response)

      // Dates follow the time zone in the session
      await Promise.all([userStore.fetchProfile(true), getSession().catch(() => null)])

      toast.add({
        title: t.value('settings_page_toast_profile_title'),
        description: t.value('settings_page_toast_profile_description'),
        color: 'success'
      })
    } catch (error: any) {
      console.error('Profile update failed:', {
        status: error.statusCode,
        statusText: error.statusMessage,
        data: error.data,
        payload
      })
      // A refusal stored nothing; anything else may have
      if (!isRefusal(error)) {
        unconfirmedProfile.value = { ...unconfirmedProfile.value, ...payload }
      }

      const errorMessage = errorText(error) || t.value('settings_page_toast_profile_failed')
      // An array holds validation issues, an object the code of the message.
      const issues = error.data?.data
      const validationErrors = Array.isArray(issues)
        ? issues.map((e: any) => `${e.path.join('.')}: ${e.message}`).join(', ')
        : ''

      toast.add({
        title: t.value('settings_page_toast_update_failed'),
        description: validationErrors
          ? t.value('settings_page_toast_invalid_input', { errors: validationErrors })
          : errorMessage,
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
    // A detected weight is in kg, as page state and the API without a unit are
    Object.assign(profile.value, updatePayload)

    try {
      await $fetch<any, string & {}>('/api/profile', {
        method: 'PATCH',
        body: updatePayload
      })

      toast.add({
        title: t.value('settings_page_toast_profile_title'),
        description: t.value('settings_page_toast_synced_description'),
        color: 'success'
      })

      confirmProfileFields(updatePayload)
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
        title: t.value('settings_page_toast_update_failed'),
        description: serverError(error) || t.value('settings_page_toast_sync_failed'),
        color: 'error'
      })
    }
  }

  const profileHydrated = ref(false)

  function applyServerProfile(pData: any) {
    if (!pData?.profile) return
    // A value that differs from the one known here is the sent one, or a newer one from elsewhere
    const changed = Object.keys(unconfirmedProfile.value).filter(
      (key) => key in pData.profile && pData.profile[key] !== profile.value[key]
    )
    for (const [value, unit] of [
      ['weight', 'weightUnits'],
      ['height', 'heightUnits']
    ] as const) {
      if (changed.includes(value) || changed.includes(unit)) changed.push(value, unit)
    }
    confirmProfileFields(Object.fromEntries(changed.map((key) => [key, true])))
    profile.value = { ...profile.value, ...pData.profile }
    if (pData.profile.sportSettings) {
      sportSettings.value = pData.profile.sportSettings as any[]
      loadedSportSettings = snapshotState(sportSettings.value)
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
          .map((setting: any) => setting.name || t.value('settings_page_unnamed_profile'))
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
    if (metric === 'pace') return t.value('settings_page_metric_pace')
    if (metric === 'power') return t.value('settings_page_metric_power')
    if (metric === 'heartRate') return t.value('settings_page_metric_heart_rate')
    if (metric === 'rpe') return 'RPE'
    return t.value('settings_page_metric_target')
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
              ? t.value('settings_page_default_profile')
              : t.value('settings_page_numbered_profile', { number: index + 1 }))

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
          issues.push(t.value('settings_page_issue_pace_missing'))
        }

        if (
          (primaryMetric === 'pace' || paceMode === 'zone' || paceMode === 'absolutePace') &&
          !hasThresholdPace
        ) {
          issues.push(t.value('settings_page_issue_pace_targets'))
        }

        if ((primaryMetric === 'pace' || paceMode === 'zone') && !hasPaceZones) {
          issues.push(t.value('settings_page_issue_pace_zones'))
        }

        if (primaryMetric === 'power' && !hasFtp) {
          issues.push(t.value('settings_page_issue_ftp_missing'))
        }

        if ((primaryMetric === 'power' || powerMode === 'zone') && !hasPowerZones) {
          issues.push(t.value('settings_page_issue_power_zones'))
        }

        if (primaryMetric === 'heartRate' && !hasLthr && !hasMaxHr) {
          issues.push(t.value('settings_page_issue_hr_missing'))
        }

        if (
          (primaryMetric === 'heartRate' || hrMode === 'zone') &&
          !hasHrZones &&
          !hasLthr &&
          !hasMaxHr
        ) {
          issues.push(t.value('settings_page_issue_hr_zones'))
        }

        if (primaryMetric && !['pace', 'power', 'heartRate', 'rpe'].includes(primaryMetric)) {
          issues.push(
            t.value('settings_page_issue_unknown_metric', {
              metric: normalizeMetricLabel(primaryMetric)
            })
          )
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
      const names = settings
        .map((setting: any) => setting?.name || t.value('settings_page_unnamed_profile'))
        .join(', ')
      const overlapMessage = t.value('settings_page_issue_overlap', { type, names })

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
              : t.value('settings_page_sport_profile')),
          issues: [overlapMessage]
        })
      }
    }

    return warnings
  }

  function dismissSportSettingsWarning() {
    if (sportSettingsBeforePendingSave.value) {
      sportSettings.value = withStoredProfiles(sportSettingsBeforePendingSave.value)
    }
    clearPendingSportSave()
    reopenSportDraft()
  }

  /** After the restored settings have reached the form. */
  function reopenSportDraft() {
    nextTick(() => sportSettingsForm.value?.reopenDraft?.())
  }

  // Saves go one at a time, so an older answer cannot arrive after a newer one
  let sportSaveQueue: Promise<void> = Promise.resolve()
  let queuedSportSaves = 0
  let refusedSportSaves = 0
  let latestSportEdit = 0
  type SportSave = { list: any[]; before: any[] | null; edit: number }
  const waitingSportSaves: SportSave[] = []
  // External IDs of profiles removed before the save that creates them told their IDs
  const removedUnsavedSports = new Set<string>()

  /**
   * `list` with what saves since it was made have told: the IDs of profiles they created, and the
   * profiles that are stored and not waiting to be deleted.
   */
  function withStoredProfiles(list: any[]) {
    const result = list.map((setting: any) => {
      if (setting.id || !setting.externalId) return setting
      const stored = loadedSportSettings.find((other) => other.externalId === setting.externalId)
      return stored ? { ...setting, id: stored.id } : setting
    })
    loadedSportSettings.forEach((stored, index) => {
      if (!stored.id || deletedSportSettingIds.value.includes(stored.id)) return
      if (!result.some((setting: any) => setting.id === stored.id)) {
        result.splice(index, 0, stored)
      }
    })
    return result
  }

  function persistSportSettings(updatedSettings: any[]) {
    const save: SportSave = {
      list: updatedSettings,
      before: sportSettingsBeforePendingSave.value,
      edit: latestSportEdit
    }
    waitingSportSaves.push(save)
    const refusedBefore = refusedSportSaves
    queuedSportSaves++
    savingSportSettings.value = true
    sportSaveQueue = sportSaveQueue
      .then(async () => {
        waitingSportSaves.shift()
        // A save built on refused values would be refused too
        if (refusedBefore === refusedSportSaves) {
          await sendSportSettings(save)
        }
      })
      .finally(() => {
        if (--queuedSportSaves === 0) savingSportSettings.value = false
      })
    return sportSaveQueue
  }

  /** After a lost answer the server may have deleted them after all. */
  async function dropDeletedSportSettings(ids: string[]) {
    const server = await $fetch<any, string & {}>('/api/profile').catch(() => null)
    const stored = server?.profile?.sportSettings
    if (!Array.isArray(stored)) return
    const gone = ids.filter((id) => !stored.some((setting: any) => setting.id === id))
    if (!gone.length) return
    sportSettings.value = sportSettings.value.filter((setting) => !gone.includes(setting.id))
    loadedSportSettings = loadedSportSettings.filter((setting) => !gone.includes(setting.id))
  }

  /**
   * A creation whose answer was lost may have stored a profile that was removed since. Its ID is
   * looked up, so that the removal deletes it.
   */
  async function findRemovedUnsavedSports(list: any[]) {
    const removed = [...removedUnsavedSports].filter(
      (externalId) => !list.some((setting: any) => setting.externalId === externalId)
    )
    if (!removed.length) return
    const server = await $fetch<any, string & {}>('/api/profile', {
      // Later saves wait for this one
      timeout: 60_000
    }).catch(() => null)
    for (const { id, externalId } of server?.profile?.sportSettings ?? []) {
      if (id && removed.includes(externalId) && removedUnsavedSports.delete(externalId)) {
        deletedSportSettingIds.value.push(id)
      }
    }
  }

  /** Brings an answer to everything that was made before it came. */
  function applySavedToLaterEdits(sent: any[], saved: any[]) {
    for (const { id, externalId } of saved) {
      if (id && removedUnsavedSports.delete(externalId)) deletedSportSettingIds.value.push(id)
    }
    const update = (list: any[]) => takeOverSaved(list, sent, saved)
    for (const save of waitingSportSaves) {
      save.list = update(save.list)
      save.before = save.before && update(save.before)
    }
    for (const list of [sportSettings, pendingSportSettingsSave, sportSettingsBeforePendingSave]) {
      if (list.value) list.value = update(list.value)
    }
  }

  async function sendSportSettings({ list: updatedSettings, before, edit }: SportSave) {
    const list = withStoredProfiles(updatedSettings)
    await findRemovedUnsavedSports(list)
    // A profile that is back in the list (cancelled or reloaded) is not deleted
    const deletedIds = deletedSportSettingIds.value.filter(
      (id) => !list.some((setting: any) => setting.id === id)
    )
    const changes = sportSettingsChanges(loadedSportSettings, list, unconfirmedSportFields)
    try {
      const response = await $fetch<any, string & {}>('/api/profile', {
        method: 'PATCH',
        // Later saves wait for this one
        timeout: 60_000,
        body: {
          sportSettings: changes,
          deletedSportSettingIds: deletedIds
        }
      })
      for (const { id } of changes) unconfirmedSportFields.delete(id)
      deletedSportSettingIds.value = deletedSportSettingIds.value.filter(
        (id) => !deletedIds.includes(id)
      )
      // New profiles get their IDs here, so they can be deleted without a reload
      const saved = mergeSavedSportSettings(list, response.profile.sportSettings)
      loadedSportSettings = snapshotState(saved)
      applySavedToLaterEdits(list, response.profile.sportSettings)
      // A newer edit stays on screen until its own save answers
      sportSettings.value =
        edit === latestSportEdit ? saved : withStoredProfiles(sportSettings.value)
      // The general values follow the Default profile, and a new sport starts with them
      for (const key of ['ftp', 'lthr', 'maxHr', 'restingHr']) {
        if (response.profile[key] !== undefined) profile.value[key] = response.profile[key]
      }
      await userStore.fetchProfile(true)

      toast.add({
        title: t.value('settings_page_toast_sports_title'),
        description: t.value('settings_page_toast_sports_description'),
        color: 'success'
      })
      if (edit === latestSportEdit) clearPendingSportSave()
    } catch (error: any) {
      console.error('Sport settings update failed:', {
        status: error.statusCode,
        statusText: error.statusMessage,
        data: error.data,
        payload: { sportSettings: updatedSettings }
      })
      // A refusal stored nothing; anything else may have
      if (!isRefusal(error)) {
        for (const { id, ...fields } of changes) {
          if (!id) continue
          const sent = unconfirmedSportFields.get(id) ?? new Set<string>()
          Object.keys(fields).forEach((key) => sent.add(key))
          unconfirmedSportFields.set(id, sent)
        }
      }
      toast.add({
        title: t.value('settings_page_toast_update_failed'),
        description: serverError(error) || t.value('settings_page_toast_sports_failed'),
        color: 'error'
      })
      // Refused values would be sent again, and refused again, with every later save
      if (error.statusCode === 400 && before) {
        refusedSportSaves++
        deletedSportSettingIds.value = []
        removedUnsavedSports.clear()
        sportSettings.value = withStoredProfiles(before)
        clearPendingSportSave()
        reopenSportDraft()
      } else if (deletedIds.length) {
        // A deletion that failed is not repeated by a later save
        deletedSportSettingIds.value = deletedSportSettingIds.value.filter(
          (id) => !deletedIds.includes(id)
        )
        sportSettings.value = withStoredProfiles(sportSettings.value)
        if (edit === latestSportEdit) clearPendingSportSave()
        await dropDeletedSportSettings(deletedIds)
      }
    }
  }

  function clearPendingSportSave() {
    pendingSportSettingsSave.value = null
    sportSettingsSaveWarnings.value = []
    sportSettingsBeforePendingSave.value = null
    showSportSettingsWarningModal.value = false
  }

  async function confirmSaveSportSettings() {
    if (!pendingSportSettingsSave.value) return
    await persistSportSettings(pendingSportSettingsSave.value)
  }

  // Save updated sport settings manually
  async function updateSportSettings(updatedSettings: any[], deletedId?: string) {
    latestSportEdit++
    if (deletedId) deletedSportSettingIds.value.push(deletedId)
    for (const { id, externalId } of sportSettings.value) {
      if (id || !externalId) continue
      if (!updatedSettings.some((setting: any) => setting.externalId === externalId)) {
        removedUnsavedSports.add(externalId)
      }
    }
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

  useHead(() => ({
    title: t.value('settings_page_meta_title'),
    meta: [
      {
        name: 'description',
        content: t.value('settings_page_meta_description')
      }
    ]
  }))
</script>
