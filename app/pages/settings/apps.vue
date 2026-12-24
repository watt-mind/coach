<template>
  <div class="space-y-6">
    <UCard :ui="{ ...profileSettingsCardUi, body: 'hidden' }">
      <template #header>
        <div class="flex items-start justify-between gap-4">
          <div>
            <h2 class="text-xl font-bold uppercase tracking-tight">{{ t('apps_header') }}</h2>
            <p class="text-sm text-gray-500 dark:text-gray-400">
              {{ t('apps_header_desc') }}
            </p>
          </div>
          <UButton
            color="neutral"
            variant="outline"
            icon="i-heroicons-adjustments-horizontal"
            @click="
              () => {
                void openIngestionSettingsModal()
              }
            "
          >
            {{ tr('apps_ingestion_settings', 'Ingestion Settings') }}
          </UButton>
        </div>
      </template>
    </UCard>
    <UAlert
      v-if="intervalsConnected && !intervalsStravaWarningDismissed"
      :title="t('apps_strava_sync_title')"
      icon="i-heroicons-exclamation-triangle"
      color="warning"
      variant="soft"
      :close="{ color: 'warning', variant: 'link' }"
      :description="t('apps_strava_sync_desc')"
      @update:open="intervalsStravaWarningDismissed = true"
    />
    <UAlert
      v-for="integration in rateLimitedIntegrations"
      :key="integration.provider"
      :title="
        tr('apps_rate_limited_title', '{provider} rate limit reached', {
          provider: getProviderName(integration.provider)
        })
      "
      icon="i-heroicons-exclamation-triangle"
      color="warning"
      variant="soft"
      :description="
        integration.errorMessage ||
        tr('apps_rate_limited_description', 'Rate limited by {provider}. Try again later.', {
          provider: getProviderName(integration.provider)
        })
      "
    />
    <SettingsConnectedApps
      :intervals-connected="intervalsConnected"
      :intervals-ingest-workouts="intervalsIngestWorkouts"
      :whoop-connected="whoopConnected"
      :whoop-ingest-workouts="whoopIngestWorkouts"
      :oura-connected="ouraConnected"
      :oura-ingest-workouts="ouraIngestWorkouts"
      :withings-connected="withingsConnected"
      :withings-ingest-workouts="withingsIngestWorkouts"
      :yazio-connected="yazioConnected"
      :fitbit-connected="fitbitConnected"
      :strava-connected="stravaConnected"
      :strava-ingest-workouts="stravaIngestWorkouts"
      :rouvy-connected="rouvyConnected"
      :hevy-connected="hevyConnected"
      :hevy-ingest-workouts="hevyIngestWorkouts"
      :liftosaur-connected="liftosaurConnected"
      :liftosaur-ingest-workouts="liftosaurIngestWorkouts"
      :polar-connected="polarConnected"
      :polar-ingest-workouts="polarIngestWorkouts"
      :garmin-connected="garminConnected"
      :garmin-ingest-workouts="garminIngestWorkouts"
      :garmin-error-message="garminErrorMessage"
      :wahoo-connected="wahooConnected"
      :wahoo-ingest-workouts="wahooIngestWorkouts"
      :ultrahuman-connected="ultrahumanConnected"
      :ultrahuman-ingest-workouts="ultrahumanIngestWorkouts"
      :telegram-connected="telegramConnected"
      :syncing-providers="syncingProviders"
      :integration-settings="integrationSettings"
      @disconnect="disconnectIntegration"
      @sync="syncIntegration"
      @sync-profile="syncProfile"
      @connect-telegram="connectTelegram"
      @update-setting="updateIntegrationSetting"
    />

    <USeparator class="my-8" />

    <div>
      <div>
        <h2 class="text-2xl font-bold">
          {{ tr('apps_available_header', 'Applications that can connect to Coach Watts') }}
        </h2>
        <p class="text-neutral-500">
          {{
            tr(
              'apps_available_description',
              'Discover third-party applications that can access your Coach Watts account.'
            )
          }}
        </p>
      </div>

      <div v-if="pendingApplications" class="space-y-4 mt-6">
        <USkeleton v-for="i in 2" :key="`public-app-skeleton-${i}`" class="h-24 w-full" />
      </div>

      <div
        v-else-if="mergedApps.length === 0"
        class="py-12 text-center border-2 border-dashed border-gray-200 dark:border-gray-800 rounded-xl mt-6"
      >
        <UIcon
          name="i-heroicons-cube"
          class="w-12 h-12 text-gray-300 dark:text-gray-700 mx-auto mb-3"
        />
        <p class="text-sm text-gray-500 dark:text-gray-400 font-medium">
          {{ tr('apps_empty', 'No applications are available yet.') }}
        </p>
      </div>

      <div v-else class="grid grid-cols-1 md:grid-cols-2 gap-0 md:gap-4 mt-6">
        <UCard
          v-for="app in mergedApps"
          :key="app.id"
          :ui="{
            ...profileSettingsCardUi,
            body: 'flex flex-col h-full justify-between gap-4 px-0 py-4 sm:px-6 sm:py-6'
          }"
        >
          <div class="flex items-start gap-4 min-w-0">
            <UAvatar
              :src="app.logoUrl || undefined"
              :alt="app.name"
              size="lg"
              icon="i-heroicons-cube"
            />
            <div class="min-w-0 flex-1">
              <h3 class="font-semibold break-words whitespace-normal leading-snug">
                {{ app.name }}
              </h3>
              <p class="text-sm text-muted mt-1 break-words whitespace-normal leading-relaxed">
                {{ app.description || tr('apps_no_description', 'No description provided.') }}
              </p>
              <p
                v-if="app.isConnected && app.consent"
                class="text-xs text-gray-500 dark:text-gray-400 mt-1 font-medium"
              >
                {{
                  tr('apps_authorized_on', 'Authorized on {date}', {
                    date: formatDate(app.consent.createdAt)
                  })
                }}
              </p>
            </div>
          </div>

          <div v-if="app.isConnected && app.consent" class="mt-1">
            <p
              class="text-[10px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-widest mb-2"
            >
              {{ tr('apps_permissions', 'Permissions:') }}
            </p>
            <div class="flex flex-wrap gap-1.5">
              <UBadge
                v-for="scope in app.consent.scopes"
                :key="scope"
                color="neutral"
                variant="subtle"
                size="xs"
                class="font-medium"
              >
                {{ formatScope(scope) }}
              </UBadge>
            </div>
          </div>

          <div
            class="flex items-center justify-end gap-2 pt-4 border-t border-gray-100 dark:border-gray-800 mt-auto"
          >
            <template v-if="app.isConnected && app.consent">
              <UButton
                v-if="app.homepageUrl"
                :label="tr('apps_website', 'Website')"
                color="success"
                variant="solid"
                size="sm"
                class="font-bold"
                icon="i-heroicons-arrow-top-right-on-square"
                :to="app.homepageUrl"
                target="_blank"
              />
              <UButton
                :label="tr('apps_disconnect', 'Disconnect')"
                color="error"
                variant="outline"
                icon="i-heroicons-trash"
                size="sm"
                class="font-bold flex-shrink-0"
                @click="
                  () => {
                    void confirmRevoke(app.consent)
                  }
                "
              />
            </template>
            <UButton
              v-else-if="app.homepageUrl"
              :label="tr('apps_visit_website', 'Visit Website')"
              color="neutral"
              variant="outline"
              icon="i-heroicons-arrow-top-right-on-square"
              :to="app.homepageUrl"
              target="_blank"
            />
          </div>
        </UCard>
      </div>
    </div>

    <!-- Revoke Confirmation Modal -->
    <UModal
      v-model:open="isRevokeModalOpen"
      :title="tr('apps_revoke_title', t('apps_revoke_button'))"
      :description="
        tr(
          'apps_revoke_description',
          'Revoke the authorization for this application to access your Coach Watts data.'
        )
      "
    >
      <template #body>
        <p class="text-sm text-gray-600 dark:text-gray-400 font-medium">
          {{
            tr('apps_revoke_confirmation', 'Are you sure you want to revoke access for {name}?', {
              name: selectedConsent?.app.name || ''
            })
          }}
        </p>
      </template>
      <template #footer>
        <div class="flex justify-end gap-3">
          <UButton
            :label="t('banner_exit')"
            color="neutral"
            variant="ghost"
            @click="
              () => {
                isRevokeModalOpen = false
              }
            "
          />
          <UButton
            :label="t('apps_revoke_button')"
            color="error"
            :loading="revoking"
            @click="
              () => {
                void revokeAccess()
              }
            "
          />
        </div>
      </template>
    </UModal>

    <UModal
      v-model:open="isIngestionSettingsModalOpen"
      :title="tr('apps_ingestion_settings', 'Ingestion Settings')"
      :description="
        tr(
          'apps_ingestion_description',
          'Control what happens automatically after future activity imports.'
        )
      "
    >
      <template #body>
        <div class="space-y-4 sm:min-w-[440px]">
          <UFormField :label="t('apps_dedup_label')" :description="t('apps_dedup_desc')">
            <UCheckbox
              v-model="ingestionSettingsForm.autoDeduplicateWorkouts"
              :label="t('apps_dedup_checkbox')"
            />
          </UFormField>

          <p class="text-xs text-muted">
            {{ t('apps_dedup_note') }}
          </p>
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-3">
          <UButton
            color="neutral"
            variant="ghost"
            :disabled="savingIngestionSettings"
            @click="
              () => {
                isIngestionSettingsModalOpen = false
              }
            "
          >
            {{ t('banner_exit') }}
          </UButton>
          <UButton
            color="primary"
            :loading="savingIngestionSettings"
            @click="
              () => {
                void saveIngestionSettings()
              }
            "
          >
            {{ t('settings_save_changes') }}
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
  import { isAutoDeduplicateWorkoutsEnabled } from '~/utils/ingestion-settings'
  import { getRateLimitedIntegrations, isIntegrationConnected } from '~/utils/integrations'
  import { useResolvedTranslate } from '~/composables/useResolvedTranslate'
  import { profileSettingsCardUi } from '~/utils/mobile-surface-ui'

  import { INTERVALS_CONNECT_ERROR_COOKIE } from '~~/shared/integration-errors'
  const { t, tr } = useResolvedTranslate('settings')
  const { p: intervalsConnectText } = useConnectI18n('intervals')
  const intervalsConnectError = useCookie<string | null>(INTERVALS_CONNECT_ERROR_COOKIE)
  const toast = useToast()
  const router = useRouter()
  const route = useRoute()
  const userStore = useUserStore()
  const { trackIntegrationConnectSuccess } = useAnalytics()

  const intervalsStravaWarningDismissed = useCookie<boolean>('intervals-strava-warning-dismissed', {
    maxAge: 60 * 60 * 24 * 365
  })

  definePageMeta({
    middleware: 'auth'
  })

  useHead(
    computed(() => ({
      title: tr('apps_header', 'Connected Apps'),
      meta: [
        {
          name: 'description',
          content: tr(
            'apps_meta_description',
            'Manage your connected apps and integrations (Intervals.icu, Garmin Connect, WHOOP, Withings, Strava, Liftosaur, Yazio, Fitbit).'
          )
        }
      ]
    }))
  )

  // Integration status
  const { data: integrationStatus, refresh: refreshIntegrations } = useAsyncData<any>(
    'integrations-status',
    () => ($fetch as any)('/api/integrations/status'),
    {
      lazy: true,
      server: false
    }
  ) as any

  const integrations = computed(() => integrationStatus.value?.integrations)

  const intervalsConnected = computed(() => isIntegrationConnected(integrations.value, 'intervals'))

  const rateLimitedIntegrations = computed(() =>
    getRateLimitedIntegrations<any>(integrations.value)
  )

  const getIntegration = (provider: string) =>
    integrationStatus.value?.integrations?.find((i: any) => i.provider === provider)

  const isActivityIngestionEnabled = (provider: string) => {
    const integration = getIntegration(provider)
    const settings = integration?.settings || {}

    if (
      ['garmin', 'whoop', 'oura', 'withings', 'polar', 'hevy', 'liftosaur', 'strava'].includes(
        provider
      ) &&
      settings.activityPreferenceConfigured !== true
    ) {
      return true
    }

    return integration?.ingestWorkouts === true
  }

  const intervalsIngestWorkouts = computed(
    () => getIntegration('intervals')?.ingestWorkouts ?? false
  )

  const whoopConnected = computed(() => isIntegrationConnected(integrations.value, 'whoop'))

  const whoopIngestWorkouts = computed(() => isActivityIngestionEnabled('whoop'))

  const ouraConnected = computed(() => isIntegrationConnected(integrations.value, 'oura'))

  const ouraIngestWorkouts = computed(() => isActivityIngestionEnabled('oura'))

  const withingsConnected = computed(() => isIntegrationConnected(integrations.value, 'withings'))

  const withingsIngestWorkouts = computed(() => isActivityIngestionEnabled('withings'))

  const yazioConnected = computed(() => isIntegrationConnected(integrations.value, 'yazio'))

  const fitbitConnected = computed(() => isIntegrationConnected(integrations.value, 'fitbit'))

  const stravaConnected = computed(() => isIntegrationConnected(integrations.value, 'strava'))

  const stravaIngestWorkouts = computed(() => isActivityIngestionEnabled('strava'))

  const rouvyConnected = computed(() => isIntegrationConnected(integrations.value, 'rouvy'))

  const hevyConnected = computed(() => isIntegrationConnected(integrations.value, 'hevy'))

  const hevyIngestWorkouts = computed(() => isActivityIngestionEnabled('hevy'))

  const liftosaurConnected = computed(() => isIntegrationConnected(integrations.value, 'liftosaur'))

  const liftosaurIngestWorkouts = computed(() => isActivityIngestionEnabled('liftosaur'))

  const polarConnected = computed(() => isIntegrationConnected(integrations.value, 'polar'))

  const polarIngestWorkouts = computed(() => isActivityIngestionEnabled('polar'))

  const garminConnected = computed(() => isIntegrationConnected(integrations.value, 'garmin'))

  const garminIngestWorkouts = computed(() => isActivityIngestionEnabled('garmin'))

  const garminErrorMessage = computed(() => getIntegration('garmin')?.errorMessage)

  const wahooConnected = computed(() => isIntegrationConnected(integrations.value, 'wahoo'))

  const wahooIngestWorkouts = computed(() => getIntegration('wahoo')?.ingestWorkouts ?? false)

  const ultrahumanConnected = computed(() =>
    isIntegrationConnected(integrations.value, 'ultrahuman')
  )

  const ultrahumanIngestWorkouts = computed(() => isActivityIngestionEnabled('ultrahuman'))

  const telegramConnected = computed(() => isIntegrationConnected(integrations.value, 'telegram'))

  const integrationSettings = computed(() => {
    const providers = [
      'intervals',
      'whoop',
      'oura',
      'withings',
      'yazio',
      'fitbit',
      'hevy',
      'liftosaur',
      'polar',
      'garmin',
      'wahoo',
      'ultrahuman'
    ]

    return Object.fromEntries(
      providers.map((provider) => [provider, getIntegration(provider)?.settings || {}])
    )
  })

  const syncingProviders = ref(new Set<string>())

  const { data: publicApps, pending: pendingPublicApps } = (await useAsyncData<any[] | null>(
    'public-apps',
    () => ($fetch as any)('/api/oauth/public-apps'),
    {
      lazy: true,
      server: false,
      default: () => null
    }
  )) as any

  // Authorized Apps Logic
  const {
    data: consents,
    pending: pendingConsents,
    refresh: refreshConsents
  } = (await useAsyncData<any[] | null>(
    'oauth-consents',
    () => ($fetch as any)('/api/oauth/consents'),
    {
      lazy: true,
      server: false,
      default: () => null
    }
  )) as any

  const isRevokeModalOpen = ref(false)
  const revoking = ref(false)
  const selectedConsent = ref<any>(null)
  const isIngestionSettingsModalOpen = ref(false)
  const savingIngestionSettings = ref(false)
  const ingestionSettingsForm = ref({
    autoDeduplicateWorkouts: true
  })

  const autoDeduplicateWorkoutsEnabled = computed(() =>
    isAutoDeduplicateWorkoutsEnabled(userStore.user?.dashboardSettings)
  )

  const consentsByAppId = computed(() => {
    return new Map((consents.value || []).map((consent: any) => [consent.app.id, consent]))
  })

  const mergedApps = computed(() => {
    const consentMap = consentsByAppId.value
    const byId = new Map<string, any>()

    for (const app of publicApps.value || []) {
      const consent = consentMap.get(app.id) || null
      byId.set(app.id, {
        id: app.id,
        name: app.name,
        description: app.description,
        logoUrl: app.logoUrl,
        homepageUrl: app.homepageUrl,
        isConnected: Boolean(consent),
        consent
      })
    }

    for (const consent of consents.value || []) {
      if (byId.has(consent.app.id)) continue
      byId.set(consent.app.id, {
        id: consent.app.id,
        name: consent.app.name,
        description: consent.app.description,
        logoUrl: consent.app.logoUrl,
        homepageUrl: consent.app.homepageUrl,
        isConnected: true,
        consent
      })
    }

    return Array.from(byId.values()).sort((a, b) => {
      if (a.isConnected !== b.isConnected) return a.isConnected ? -1 : 1
      return String(a.name || '').localeCompare(String(b.name || ''))
    })
  })

  const pendingApplications = computed(
    () =>
      publicApps.value === null ||
      consents.value === null ||
      pendingPublicApps.value ||
      pendingConsents.value
  )

  function confirmRevoke(consent: any) {
    selectedConsent.value = consent
    isRevokeModalOpen.value = true
  }

  function openIngestionSettingsModal() {
    ingestionSettingsForm.value = {
      autoDeduplicateWorkouts: autoDeduplicateWorkoutsEnabled.value
    }
    isIngestionSettingsModalOpen.value = true
  }

  async function saveIngestionSettings() {
    savingIngestionSettings.value = true

    try {
      await $fetch<any, string & {}>('/api/user/settings', {
        method: 'PATCH',
        body: {
          dashboardSettings: {
            ingestion: {
              autoDeduplicateWorkouts: ingestionSettingsForm.value.autoDeduplicateWorkouts
            }
          }
        }
      })

      if (userStore.user) {
        userStore.user.dashboardSettings = {
          ...(userStore.user.dashboardSettings || {}),
          ingestion: {
            autoDeduplicateWorkouts: ingestionSettingsForm.value.autoDeduplicateWorkouts
          }
        }
      }

      toast.add({
        title: tr('apps_toast_settings_updated', 'Settings Updated'),
        description: tr('apps_toast_ingestion_saved', 'Ingestion settings saved successfully.'),
        color: 'success'
      })

      isIngestionSettingsModalOpen.value = false
    } catch (error: any) {
      toast.add({
        title: tr('apps_toast_update_failed', 'Update Failed'),
        description:
          error?.data?.message ||
          tr('apps_toast_ingestion_failed', 'Failed to save ingestion settings.'),
        color: 'error'
      })
    } finally {
      savingIngestionSettings.value = false
    }
  }

  async function revokeAccess() {
    if (!selectedConsent.value) return

    revoking.value = true
    try {
      await $fetch<any, string & {}>(`/api/oauth/consents/${selectedConsent.value.app.id}`, {
        method: 'DELETE'
      })
      toast.add({
        title: tr('apps_toast_success', 'Success'),
        description: tr('apps_toast_revoked', 'Access revoked successfully'),
        color: 'success'
      })
      isRevokeModalOpen.value = false
      refreshConsents()
    } catch (error: any) {
      toast.add({
        title: tr('apps_toast_error', 'Error'),
        description:
          error.data?.message || tr('apps_toast_revoke_failed', 'Failed to revoke access'),
        color: 'error'
      })
    } finally {
      revoking.value = false
    }
  }

  function formatDate(date: string) {
    return new Date(date).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    })
  }

  function formatScope(scope: string) {
    if (scope === 'offline_access') return tr('apps_scope_offline', 'Offline Access')
    const parts = scope.split(':')
    return parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(' ')
  }

  const connectTelegram = async () => {
    try {
      const res: any = await $fetch<any, string & {}>('/api/integrations/telegram/link', {
        method: 'POST'
      })
      if (res.url) {
        window.open(res.url, '_blank')
      }
    } catch (error: any) {
      toast.add({
        title: tr('apps_toast_connection_failed', 'Connection Failed'),
        description:
          error.data?.message ||
          tr('apps_toast_telegram_failed', 'Failed to generate Telegram link'),
        color: 'error'
      })
    }
  }

  const syncProfile = async (provider: string, restoreDeletedProfiles = false) => {
    try {
      if (provider !== 'intervals') return

      await $fetch<any, string & {}>('/api/integrations/intervals/sync-profile', {
        method: 'POST',
        body: { restoreDeletedProfiles }
      })
      if (restoreDeletedProfiles) await refreshIntegrations()

      toast.add({
        title: tr('apps_toast_profile_sync_started', 'Profile Sync Started'),
        description: tr(
          'apps_toast_profile_sync_desc',
          'Auto-detection task has been triggered in the background.'
        ),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: tr('apps_toast_sync_failed', 'Sync Failed'),
        description:
          error.data?.message ||
          tr('apps_toast_profile_sync_failed', 'Failed to trigger profile sync'),
        color: 'error'
      })
    }
  }

  const getProviderName = (provider: string) => {
    switch (provider) {
      case 'intervals':
        return 'Intervals.icu'
      case 'whoop':
        return 'WHOOP'
      case 'withings':
        return 'Withings'
      case 'yazio':
        return 'Yazio'
      case 'fitbit':
        return 'Fitbit'
      case 'hevy':
        return 'Hevy'
      case 'liftosaur':
        return 'Liftosaur'
      case 'polar':
        return 'Polar'
      case 'garmin':
        return 'Garmin'
      case 'oura':
        return 'Oura'
      case 'ultrahuman':
        return 'Ultrahuman'
      case 'wahoo':
        return 'Wahoo'
      case 'telegram':
        return 'Telegram'
      case 'rouvy':
        return 'ROUVY'
      case 'strava':
        return 'Strava'
      default:
        return provider.charAt(0).toUpperCase() + provider.slice(1)
    }
  }

  const syncIntegration = async (provider: string, days?: number) => {
    syncingProviders.value.add(provider)

    try {
      await $fetch<any, string & {}>('/api/integrations/sync', {
        method: 'POST',
        body: { provider, days }
      })

      const providerName = getProviderName(provider)

      toast.add({
        title: tr('apps_toast_sync_started', 'Sync Started'),
        description: tr('apps_toast_sync_started_desc', `Started syncing ${providerName} data`, {
          provider: providerName
        }),
        color: 'success'
      })

      setTimeout(() => {
        refreshIntegrations()
      }, 2000)
    } catch (error: any) {
      const statusCode = error.statusCode || error.status || error.data?.statusCode
      const conflict =
        statusCode === 409 ||
        error.data?.data?.code === 'SYNC_IN_PROGRESS' ||
        error.data?.code === 'SYNC_IN_PROGRESS'

      toast.add({
        title: conflict
          ? tr('apps_toast_sync_in_progress', 'Sync already in progress')
          : tr('apps_toast_sync_failed', 'Sync Failed'),
        description:
          error.data?.message ||
          (conflict
            ? tr(
                'apps_toast_sync_in_progress_desc',
                `${getProviderName(provider)} is already syncing. Please wait for it to finish.`,
                {
                  provider: getProviderName(provider)
                }
              )
            : tr('apps_toast_sync_failed_desc', `Failed to sync ${provider}`, { provider })),
        color: conflict ? 'warning' : 'error'
      })
    } finally {
      syncingProviders.value.delete(provider)
    }
  }

  const disconnectIntegration = async (provider: string) => {
    try {
      const endpoint =
        provider === 'whoop'
          ? '/api/integrations/whoop/disconnect'
          : provider === 'withings'
            ? '/api/integrations/withings/disconnect'
            : `/api/integrations/${provider}/disconnect`

      await $fetch<any, string & {}>(endpoint, {
        method: 'DELETE'
      })

      const providerName = getProviderName(provider)

      toast.add({
        title: tr('apps_toast_disconnected', 'Disconnected'),
        description: tr(
          'apps_toast_disconnected_desc',
          `Successfully disconnected from ${providerName}`,
          {
            provider: providerName
          }
        ),
        color: 'success'
      })

      refreshIntegrations()
    } catch (error: any) {
      toast.add({
        title: tr('apps_toast_disconnect_failed', 'Disconnect Failed'),
        description:
          error.data?.message ||
          tr('apps_toast_disconnect_failed_desc', `Failed to disconnect from ${provider}`, {
            provider
          }),
        color: 'error'
      })
    }
  }

  const updateIntegrationSetting = async (provider: string, setting: string, value: any) => {
    try {
      const body: Record<string, any> = {
        provider,
        [setting]: value
      }

      if (setting === 'ingestWorkouts') {
        body.settings = {
          ...(integrationSettings.value[provider] || {}),
          activityPreferenceConfigured: true
        }
      }

      await $fetch<any, string & {}>('/api/integrations/update', {
        method: 'POST',
        body
      })

      const providerName = getProviderName(provider)

      toast.add({
        title: tr('apps_toast_settings_updated', 'Settings Updated'),
        description: tr(
          'apps_toast_provider_updated_desc',
          `Successfully updated ${providerName} settings`,
          {
            provider: providerName
          }
        ),
        color: 'success'
      })

      refreshIntegrations()
    } catch (error: any) {
      toast.add({
        title: tr('apps_toast_update_failed', 'Update Failed'),
        description:
          error.data?.message ||
          tr('apps_toast_provider_update_failed_desc', `Failed to update ${provider} settings`, {
            provider
          }),
        color: 'error'
      })
    }
  }

  // Handle OAuth callback messages
  onMounted(() => {
    if (intervalsConnectError.value === 'account-already-linked') {
      toast.add({
        title: tr('apps_toast_connection_failed', 'Connection Failed'),
        description: intervalsConnectText(
          'account_linked',
          'This Intervals.icu account is connected to another Coach Watts account. Disconnect it there or contact support.'
        ),
        color: 'error'
      })
      intervalsConnectError.value = null
    }

    if (
      route.query.whoop_success ||
      route.query.oura_success ||
      route.query.withings_success ||
      route.query.strava_success ||
      route.query.rouvy_success ||
      route.query.fitbit_success ||
      route.query.polar_success ||
      route.query.garmin_success ||
      route.query.wahoo_success ||
      route.query.ultrahuman_success ||
      route.query.connected === 'yazio'
    ) {
      if (route.query.whoop_success) {
        trackIntegrationConnectSuccess('whoop')
        toast.add({
          title: tr('apps_toast_connected', 'Connected!'),
          description: tr('apps_toast_connected_desc', 'Successfully connected to WHOOP', {
            provider: 'WHOOP'
          }),
          color: 'success'
        })
        refreshIntegrations()
      } else if (route.query.oura_success) {
        trackIntegrationConnectSuccess('oura')
        toast.add({
          title: tr('apps_toast_connected', 'Connected!'),
          description: tr('apps_toast_connected_desc', 'Successfully connected to Oura', {
            provider: 'Oura'
          }),
          color: 'success'
        })
        refreshIntegrations()
      } else if (route.query.withings_success) {
        trackIntegrationConnectSuccess('withings')
        toast.add({
          title: tr('apps_toast_connected', 'Connected!'),
          description: tr('apps_toast_connected_desc', 'Successfully connected to Withings', {
            provider: 'Withings'
          }),
          color: 'success'
        })
        refreshIntegrations()
      } else if (route.query.strava_success) {
        trackIntegrationConnectSuccess('strava')
        toast.add({
          title: tr('apps_toast_connected', 'Connected!'),
          description: tr('apps_toast_connected_desc', 'Successfully connected to Strava', {
            provider: 'Strava'
          }),
          color: 'success'
        })
        refreshIntegrations()
      } else if (route.query.rouvy_success) {
        trackIntegrationConnectSuccess('rouvy')
        toast.add({
          title: tr('apps_toast_connected', 'Connected!'),
          description: tr('apps_toast_connected_desc', 'Successfully connected to ROUVY', {
            provider: 'ROUVY'
          }),
          color: 'success'
        })
        refreshIntegrations()
      } else if (route.query.fitbit_success) {
        trackIntegrationConnectSuccess('fitbit')
        toast.add({
          title: tr('apps_toast_connected', 'Connected!'),
          description: tr('apps_toast_connected_desc', 'Successfully connected to Fitbit', {
            provider: 'Fitbit'
          }),
          color: 'success'
        })
        refreshIntegrations()
      } else if (route.query.polar_success) {
        trackIntegrationConnectSuccess('polar')
        toast.add({
          title: tr('apps_toast_connected', 'Connected!'),
          description: tr('apps_toast_connected_desc', 'Successfully connected to Polar', {
            provider: 'Polar'
          }),
          color: 'success'
        })
        refreshIntegrations()
      } else if (route.query.garmin_success) {
        trackIntegrationConnectSuccess('garmin')
        toast.add({
          title: tr('apps_toast_connected', 'Connected!'),
          description: tr('apps_toast_connected_desc', 'Successfully connected to Garmin Connect', {
            provider: 'Garmin Connect'
          }),
          color: 'success'
        })
        refreshIntegrations()
      } else if (route.query.wahoo_success) {
        trackIntegrationConnectSuccess('wahoo')
        toast.add({
          title: tr('apps_toast_connected', 'Connected!'),
          description: tr('apps_toast_connected_desc', 'Successfully connected to Wahoo', {
            provider: 'Wahoo'
          }),
          color: 'success'
        })
        refreshIntegrations()
      } else if (route.query.ultrahuman_success) {
        trackIntegrationConnectSuccess('ultrahuman')
        toast.add({
          title: tr('apps_toast_connected', 'Connected!'),
          description: tr('apps_toast_connected_desc', 'Successfully connected to Ultrahuman', {
            provider: 'Ultrahuman'
          }),
          color: 'success'
        })
        refreshIntegrations()
      } else if (route.query.connected === 'yazio') {
        trackIntegrationConnectSuccess('yazio')
        toast.add({
          title: tr('apps_toast_connected', 'Connected!'),
          description: tr('apps_toast_connected_desc', 'Successfully connected to Yazio', {
            provider: 'Yazio'
          }),
          color: 'success'
        })
        refreshIntegrations()
      }
      router.replace({ query: {} })
    } else if (
      route.query.whoop_error ||
      route.query.oura_error ||
      route.query.withings_error ||
      route.query.strava_error ||
      route.query.rouvy_error ||
      route.query.fitbit_error ||
      route.query.garmin_error ||
      route.query.wahoo_error ||
      route.query.ultrahuman_error ||
      route.query.polar_error
    ) {
      const errorMsg = (route.query.whoop_error ||
        route.query.oura_error ||
        route.query.withings_error ||
        route.query.strava_error ||
        route.query.rouvy_error ||
        route.query.fitbit_error ||
        route.query.garmin_error ||
        route.query.wahoo_error ||
        route.query.ultrahuman_error ||
        route.query.polar_error) as string
      const provider = route.query.whoop_error
        ? 'WHOOP'
        : route.query.oura_error
          ? 'Oura'
          : route.query.withings_error
            ? 'Withings'
            : route.query.strava_error
              ? 'Strava'
              : route.query.rouvy_error
                ? 'ROUVY'
                : route.query.fitbit_error
                  ? 'Fitbit'
                  : route.query.polar_error
                    ? 'Polar'
                    : route.query.garmin_error
                      ? 'Garmin'
                      : route.query.wahoo_error
                        ? 'Wahoo'
                        : route.query.ultrahuman_error
                          ? 'Ultrahuman'
                          : 'Strava'
      const description =
        errorMsg === 'no_code'
          ? tr('apps_toast_auth_cancelled', 'Authorization was cancelled or no code was received')
          : tr('apps_toast_connect_failed_desc', `Failed to connect to ${provider}: ${errorMsg}`, {
              provider,
              error: errorMsg
            })

      toast.add({
        title: tr('apps_toast_connection_failed', 'Connection Failed'),
        description,
        color: 'error'
      })
      router.replace({ query: {} })
    }
  })
</script>
