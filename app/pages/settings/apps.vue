<template>
  <div class="space-y-6">
    <header>
      <div class="flex flex-col items-start gap-3 sm:flex-row sm:justify-between sm:gap-4">
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
            {{ t('apps_header') }}
          </h1>
          <p class="text-sm text-muted">
            {{ t('apps_header_desc') }}
          </p>
        </div>
        <UButton
          color="neutral"
          variant="outline"
          icon="i-ph-sliders-horizontal-bold"
          @click="
            () => {
              void openIngestionSettingsModal()
            }
          "
        >
          {{ tr('apps_ingestion_settings', 'Ingestion Settings') }}
        </UButton>
      </div>
    </header>
    <DeveloperAccountNotice v-if="isDeveloperAccount" />

    <UAlert
      v-if="intervalsConnected && !stravaConnected && !intervalsStravaWarningDismissed"
      :title="t('apps_strava_sync_title')"
      icon="i-ph-warning-bold"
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
      icon="i-ph-warning-bold"
      color="warning"
      variant="soft"
      :description="
        integration.errorMessage ||
        tr('apps_rate_limited_description', 'Rate limited by {provider}. Try again later.', {
          provider: getProviderName(integration.provider)
        })
      "
    />
    <div v-if="pendingIntegrations" class="grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-4">
      <USkeleton v-for="i in 12" :key="i" class="h-20 w-full rounded-lg" />
    </div>
    <!-- Without an answer nobody knows what is connected. -->
    <UAlert
      v-else-if="!integrationStatus"
      :title="$t({ key: 'error_page_failed_title', ns: 'common' })"
      icon="i-ph-warning-bold"
      color="error"
      variant="soft"
      :actions="[
        {
          label: $t({ key: 'retry', ns: 'common' }),
          color: 'neutral',
          variant: 'outline',
          onClick: () => {
            void refreshIntegrations()
          }
        }
      ]"
    />
    <SettingsConnectedApps
      v-else-if="!isDeveloperAccount"
      :intervals-connected="intervalsConnected"
      :intervals-ingest-workouts="intervalsIngestWorkouts"
      :whoop-connected="whoopConnected"
      :whoop-ingest-workouts="whoopIngestWorkouts"
      :oura-connected="ouraConnected"
      :oura-ingest-workouts="ouraIngestWorkouts"
      :withings-connected="withingsConnected"
      :withings-ingest-workouts="withingsIngestWorkouts"
      :yazio-connected="yazioConnected"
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
      :integrations="integrations"
      :integration-settings="integrationSettings"
      @disconnect="disconnectIntegration"
      @sync="syncIntegration"
      @sync-profile="syncProfile"
      @connect-telegram="connectTelegram"
      @update-setting="updateIntegrationSetting"
    />

    <USeparator class="my-8" />

    <div v-if="pendingApplications" class="space-y-4">
      <USkeleton v-for="i in 2" :key="`public-app-skeleton-${i}`" class="h-24 w-full" />
    </div>

    <section v-for="group in appGroups" v-else :key="group.title" class="space-y-4">
      <div>
        <h2 class="text-lg font-semibold text-highlighted">{{ group.title }}</h2>
        <p v-if="group.description" class="text-sm text-muted">{{ group.description }}</p>
      </div>

      <div
        v-if="group.apps.length === 0"
        class="py-12 text-center border-2 border-dashed border-default rounded-xl"
      >
        <UIcon name="i-ph-package-bold" class="w-12 h-12 text-dimmed mx-auto mb-3" />
        <p class="text-sm text-muted font-medium">
          {{ tr('apps_empty', 'No applications are available yet.') }}
        </p>
      </div>

      <div v-else class="grid grid-cols-1 md:grid-cols-2 gap-3 md:gap-4">
        <UCard
          v-for="app in group.apps"
          :key="app.id"
          :ui="{ body: 'flex flex-col h-full justify-between gap-4 p-4 sm:p-4' }"
        >
          <div class="flex items-start gap-3 min-w-0">
            <UAvatar
              :src="app.logoUrl || undefined"
              :alt="app.name"
              size="lg"
              icon="i-ph-package-bold"
            />
            <div class="min-w-0 flex-1 break-words">
              <h3 class="text-base font-semibold text-highlighted">{{ app.name }}</h3>
              <p class="text-sm text-muted mt-1 leading-relaxed">
                {{ app.description || tr('apps_no_description', 'No description provided.') }}
              </p>
              <p v-if="app.consent" class="text-xs text-muted mt-1">
                {{
                  tr('apps_authorized_on', 'Authorized on {date}', {
                    date: formatDate(app.consent.createdAt)
                  })
                }}
              </p>
            </div>
          </div>

          <div v-if="app.consent">
            <p class="text-xs font-medium text-muted mb-2">
              {{ tr('apps_permissions', 'Permissions:') }}
            </p>
            <div class="flex flex-wrap gap-1.5">
              <UBadge
                v-for="scope in app.consent.scopes"
                :key="scope"
                color="neutral"
                variant="subtle"
                size="sm"
              >
                {{ formatScope(scope) }}
              </UBadge>
            </div>
          </div>

          <div
            v-if="app.homepageUrl || (app.consent && !coachingStore.isCoachingMode)"
            class="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-default mt-auto"
          >
            <UButton
              v-if="app.homepageUrl"
              :label="
                app.consent
                  ? tr('apps_website', 'Website')
                  : tr('apps_visit_website', 'Visit Website')
              "
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-ph-arrow-square-out-bold"
              :to="app.homepageUrl"
              target="_blank"
            />
            <UButton
              v-if="app.consent && !coachingStore.isCoachingMode"
              :label="tr('apps_disconnect', 'Disconnect')"
              color="error"
              variant="outline"
              icon="i-ph-trash-bold"
              size="sm"
              @click="
                () => {
                  void confirmRevoke(app.consent)
                }
              "
            />
          </div>
        </UCard>
      </div>
    </section>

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
        <p class="text-sm text-toned font-medium">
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
            :label="$t({ key: 'common_cancel', ns: 'common' })"
            color="neutral"
            variant="outline"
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
            variant="outline"
            :disabled="savingIngestionSettings"
            @click="
              () => {
                isIngestionSettingsModalOpen = false
              }
            "
          >
            {{ $t({ key: 'common_cancel', ns: 'common' }) }}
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
  import { useTranslate } from '@tolgee/vue'
  import { isAutoDeduplicateWorkoutsEnabled } from '~/utils/ingestion-settings'
  import { getRateLimitedIntegrations, isIntegrationConnected } from '~/utils/integrations'
  import { useResolvedTranslate } from '~/composables/useResolvedTranslate'

  import { INTERVALS_CONNECT_ERROR_COOKIE } from '~~/shared/integration-errors'

  const { serverError } = useServerMessage()
  const { t, tr } = useResolvedTranslate('settings')
  const { t: tAuth } = useTranslate('auth')
  const { formatDate } = useFormat()
  const { p: intervalsConnectText } = useConnectI18n('intervals')
  const intervalsConnectError = useCookie<string | null>(INTERVALS_CONNECT_ERROR_COOKIE)
  const toast = useToast()
  const coachingStore = useCoachingStore()
  const { data: session } = useAuth()
  // A developer account can't connect services. A coach sees the apps of the athlete.
  const isDeveloperAccount = computed(
    () => !!session.value?.user?.isDeveloperAccount && !coachingStore.isCoachingMode
  )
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
            'Manage your connected apps and integrations (Intervals.icu, Garmin Connect, WHOOP, Withings, Strava, Liftosaur, Yazio).'
          )
        }
      ]
    }))
  )

  const fetchPage = usePageFetch()
  const {
    data: integrationStatus,
    pending: pendingIntegrations,
    refresh: refreshIntegrations
  } = await usePageData<any>('settings-integrations', () => fetchPage('/api/integrations/status'))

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

  const [
    { data: publicApps, pending: pendingPublicApps },
    { data: consents, pending: pendingConsents, refresh: refreshConsents }
  ] = (await Promise.all([
    usePageData<any[]>('public-apps', () => fetchPage('/api/oauth/public-apps')),
    usePageData<any[]>('oauth-consents', () => fetchPage('/api/oauth/consents'))
  ])) as any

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

  /** Apps with access are listed apart from the ones that could get it. */
  const appGroups = computed(() => {
    const authorized = mergedApps.value.filter((app) => app.isConnected)
    const others = mergedApps.value.filter((app) => !app.isConnected)
    return [
      ...(authorized.length
        ? [
            {
              title: tr('apps_authorized_header', 'Apps with access to your account'),
              apps: authorized
            }
          ]
        : []),
      ...(others.length || !authorized.length
        ? [
            {
              title: tr('apps_available_header', 'Applications that can connect to Coach Watts'),
              description: tr(
                'apps_available_description',
                'Discover third-party applications that can access your Coach Watts account.'
              ),
              apps: others
            }
          ]
        : [])
    ]
  })

  const pendingApplications = computed(() => pendingPublicApps.value || pendingConsents.value)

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
          serverError(error) ||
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
          serverError(error) || tr('apps_toast_revoke_failed', 'Failed to revoke access'),
        color: 'error'
      })
    } finally {
      revoking.value = false
    }
  }

  function formatScope(scope: string) {
    if (scope === 'offline_access') return tr('apps_scope_offline', 'Offline Access')
    // The same plain names as on the screen where access was granted.
    const key = `oauth_scope_${scope.replace(':', '_')}_title`
    const label = tAuth.value(key)
    return label === key ? scope : label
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
          serverError(error) ||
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
          serverError(error) ||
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
          serverError(error) ||
          (conflict
            ? tr(
                'apps_toast_sync_in_progress_desc',
                `${getProviderName(provider)} is already syncing. Please wait for it to finish.`,
                {
                  provider: getProviderName(provider)
                }
              )
            : tr('apps_toast_sync_failed_desc', `Failed to sync ${getProviderName(provider)}`, {
                provider: getProviderName(provider)
              })),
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
          serverError(error) ||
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
          serverError(error) ||
          tr('apps_toast_provider_update_failed_desc', `Failed to update ${provider} settings`, {
            provider
          }),
        color: 'error'
      })
    }
  }

  const { pageAfterConnecting } = useOnboardingStatus()

  // Handle OAuth callback messages
  onMounted(async () => {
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
      const nextPage = await pageAfterConnecting()
      // They may have gone somewhere else in the meantime.
      if (route.path === '/settings/apps') await router.replace(nextPage)
    } else if (
      route.query.whoop_error ||
      route.query.oura_error ||
      route.query.withings_error ||
      route.query.strava_error ||
      route.query.rouvy_error ||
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
          : errorMsg === 'account-already-linked'
            ? tr(
                'apps_toast_account_linked_desc',
                `This ${provider} account is connected to another Coach Watts account. Disconnect it there or contact support.`,
                { provider }
              )
            : errorMsg === 'connection_failed'
              ? tr(
                  'apps_toast_connect_failed_retry',
                  `Failed to connect to ${provider}. Please try again.`,
                  { provider }
                )
              : tr(
                  'apps_toast_connect_failed_desc',
                  `Failed to connect to ${provider}: ${errorMsg}`,
                  { provider, error: errorMsg }
                )

      toast.add({
        title: tr('apps_toast_connection_failed', 'Connection Failed'),
        description,
        color: 'error'
      })
      router.replace({ query: {} })
    }
  })
</script>
