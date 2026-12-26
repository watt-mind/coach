<template>
  <div class="space-y-8">
    <UAlert
      v-if="coachingStore.isCoachingMode"
      color="warning"
      variant="soft"
      icon="i-ph-warning-bold"
      :title="t('apps_coaching_mode')"
    />
    <section v-for="group in serviceGroups" :key="group.title" class="space-y-3">
      <h2 class="text-lg font-semibold text-highlighted">{{ group.title }}</h2>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3 md:gap-4">
        <UCard
          v-for="service in group.services"
          :key="service.id"
          :ui="{ body: 'flex flex-wrap items-center gap-x-4 gap-y-3 h-full p-4 sm:p-4' }"
        >
          <div class="flex min-w-0 flex-1 basis-60 items-center gap-3">
            <div
              class="w-12 h-12 rounded-lg flex items-center justify-center shrink-0 overflow-hidden ring-1 ring-default"
              :class="service.id === 'ultrahuman' ? 'bg-black p-1.5' : 'bg-white'"
            >
              <UIcon
                v-if="service.id === 'telegram'"
                name="i-simple-icons-telegram"
                class="w-8 h-8 text-[#26A5E4]"
              />
              <img
                v-else
                :src="`/images/logos/${service.logo}`"
                :alt="t('apps_logo_alt', { provider: service.name })"
                width="48"
                height="48"
                loading="lazy"
                decoding="async"
                :class="service.contain ? 'w-8 h-8 object-contain' : 'w-full h-full object-cover'"
              />
            </div>
            <div class="min-w-0 break-words">
              <h3 class="text-base font-semibold text-highlighted">{{ service.name }}</h3>
              <p class="text-sm text-muted">{{ t(`apps_card_${service.id}_desc`) }}</p>
              <p v-if="service.failed" class="mt-1 text-sm font-medium text-warning">
                {{ t('apps_last_sync_failed') }}
              </p>
              <p v-if="service.lastSyncAt" class="mt-1 text-xs text-muted">
                {{ t('apps_last_synced', { time: formatRelativeTime(service.lastSyncAt) }) }}
              </p>
            </div>
          </div>

          <UAlert
            v-if="
              service.id === 'garmin' &&
              garminConnected &&
              (garminErrorMessage === GARMIN_HISTORY_NOT_SHARED_MESSAGE ||
                garminErrorMessage === SERVER_MESSAGES.garmin_partial_sync)
            "
            color="warning"
            variant="subtle"
            icon="i-ph-warning-bold"
            :description="
              garminErrorMessage === SERVER_MESSAGES.garmin_partial_sync
                ? $t({ key: 'garmin_partial_sync', ns: 'server-errors' })
                : garminErrorMessage
            "
          />

          <div class="ml-auto flex shrink-0 items-center justify-end gap-2">
            <template v-if="!service.connected">
              <UTooltip
                :text="
                  service.disabled
                    ? t('apps_integration_unavailable', { provider: service.name })
                    : ''
                "
                :disabled="!service.disabled"
                :content="{ side: 'top' }"
              >
                <div class="flex flex-col items-end gap-1">
                  <UButton
                    color="neutral"
                    variant="outline"
                    :disabled="service.disabled || coachingStore.isCoachingMode"
                    :icon="service.id === 'telegram' ? 'i-ph-paper-plane-tilt-bold' : undefined"
                    @click="
                      () => {
                        connectService(service.id)
                      }
                    "
                  >
                    {{
                      service.disabled
                        ? t('apps_status_unavailable')
                        : service.failed
                          ? t('apps_button_reconnect')
                          : service.id === 'telegram'
                            ? t('apps_button_connect_bot')
                            : t('apps_button_connect')
                    }}
                  </UButton>
                  <UButton
                    v-if="service.id === 'intervals' && intervalsOauthEnabled"
                    color="neutral"
                    variant="link"
                    size="xs"
                    :padded="false"
                    :disabled="coachingStore.isCoachingMode"
                    @click="
                      () => {
                        trackIntegrationConnectStart('intervals')
                        navigateTo('/connect-intervals')
                      }
                    "
                  >
                    {{ t('apps_button_connect_manual') }}
                  </UButton>
                </div>
              </UTooltip>
            </template>
            <UButton
              v-else-if="service.id !== 'telegram'"
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-ph-arrows-clockwise-bold"
              :loading="syncingProviders.has(service.id)"
              @click="
                () => {
                  void $emit('sync', service.id)
                }
              "
            >
              {{ t('apps_button_sync_now') }}
            </UButton>
            <UDropdownMenu v-if="service.connected || service.failed" :items="service.actions">
              <UButton
                :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
                color="neutral"
                variant="outline"
                size="sm"
                icon="i-ph-dots-three-bold"
              />
            </UDropdownMenu>
          </div>
        </UCard>
      </div>
    </section>

    <UModal
      v-model:open="advancedSyncModalOpen"
      :title="t('apps_advanced_sync_title', { provider: advancedSyncProviderName })"
      :description="t('apps_advanced_sync_desc')"
    >
      <template #body>
        <div class="space-y-4">
          <p>
            {{ t('apps_advanced_sync_body', { provider: advancedSyncProviderName }) }}
          </p>
          <USelectMenu
            v-model="selectedDays"
            :aria-label="t('apps_sync_select_duration')"
            :items="[
              { label: t('apps_sync_last_days', { days: 30 }), value: 30 },
              { label: t('apps_sync_last_days', { days: 90 }), value: 90 },
              { label: t('apps_sync_last_days', { days: 180 }), value: 180 },
              { label: t('apps_sync_last_days', { days: 365 }), value: 365 },
              { label: t('apps_sync_all_time'), value: 3650 }
            ]"
            value-key="value"
            label-key="label"
            :placeholder="t('apps_sync_select_duration')"
          />
        </div>
      </template>

      <template #footer>
        <div class="flex justify-end gap-2">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                advancedSyncModalOpen = false
              }
            "
          >
            {{ t('apps_button_cancel') }}
          </UButton>
          <UButton
            color="primary"
            :disabled="!selectedDays"
            @click="
              () => {
                $emit('sync', advancedSyncProvider, selectedDays)
                advancedSyncModalOpen = false
              }
            "
          >
            {{ t('apps_button_sync') }}
          </UButton>
        </div>
      </template>
    </UModal>

    <UModal
      v-model:open="ultrahumanAdvancedSyncModalOpen"
      :title="t('apps_advanced_sync_title', { provider: 'Ultrahuman' })"
      :description="t('apps_advanced_sync_desc')"
    >
      <template #body>
        <div class="space-y-4">
          <p>{{ t('apps_advanced_sync_body', { provider: 'Ultrahuman' }) }}</p>
          <USelectMenu
            v-model="selectedDays"
            :aria-label="t('apps_sync_select_duration')"
            :items="[
              { label: t('apps_sync_last_days', { days: 30 }), value: 30 },
              { label: t('apps_sync_last_days', { days: 90 }), value: 90 },
              { label: t('apps_sync_last_days', { days: 180 }), value: 180 },
              { label: t('apps_sync_last_days', { days: 365 }), value: 365 }
            ]"
            value-key="value"
            label-key="label"
            :placeholder="t('apps_sync_select_duration')"
          />
        </div>
      </template>

      <template #footer>
        <div class="flex justify-end gap-2">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                ultrahumanAdvancedSyncModalOpen = false
              }
            "
          >
            {{ t('apps_button_cancel') }}
          </UButton>
          <UButton
            color="primary"
            :disabled="!selectedDays"
            @click="
              () => {
                $emit('sync', 'ultrahuman', selectedDays)
                ultrahumanAdvancedSyncModalOpen = false
              }
            "
          >
            {{ t('apps_button_sync') }}
          </UButton>
        </div>
      </template>
    </UModal>

    <UModal
      v-model:open="intervalsSettingsModalOpen"
      :title="t('apps_settings_title', { provider: 'Intervals.icu' })"
      :description="t('apps_intervals_settings_desc')"
    >
      <template #body>
        <div class="space-y-6 sm:min-w-[400px]">
          <UFormField
            :label="t('apps_intervals_readiness_label')"
            :description="t('apps_intervals_readiness_desc')"
          >
            <USelectMenu
              :model-value="getProviderSettings('intervals')?.readinessScale || 'STANDARD'"
              :items="[
                { label: t('apps_scale_standard'), value: 'STANDARD' },
                { label: t('apps_scale_ten'), value: 'TEN_POINT' },
                { label: t('apps_scale_polar'), value: 'POLAR' },
                { label: t('apps_scale_hrv4training'), value: 'HRV4TRAINING' }
              ]"
              value-key="value"
              class="w-full"
              @update:model-value="
                (value: any) =>
                  $emit('updateSetting', 'intervals', 'settings', {
                    ...getProviderSettings('intervals'),
                    readinessScale: value
                  })
              "
            />
          </UFormField>

          <UFormField
            :label="t('apps_intervals_sleep_label')"
            :description="t('apps_intervals_sleep_desc')"
          >
            <USelectMenu
              :model-value="getProviderSettings('intervals')?.sleepScoreScale || 'STANDARD'"
              :items="[
                { label: t('apps_scale_standard'), value: 'STANDARD' },
                { label: t('apps_scale_ten'), value: 'TEN_POINT' },
                { label: t('apps_scale_polar'), value: 'POLAR' }
              ]"
              value-key="value"
              class="w-full"
              @update:model-value="
                (value: any) =>
                  $emit('updateSetting', 'intervals', 'settings', {
                    ...getProviderSettings('intervals'),
                    sleepScoreScale: value
                  })
              "
            />
          </UFormField>

          <UFormField
            :label="t('apps_intervals_planned_label')"
            :description="t('apps_intervals_planned_desc')"
          >
            <UCheckbox
              :model-value="getProviderSettings('intervals')?.importPlannedWorkouts !== false"
              :label="t('apps_intervals_enable_sync')"
              @update:model-value="
                (checked: any) =>
                  $emit('updateSetting', 'intervals', 'settings', {
                    ...getProviderSettings('intervals'),
                    importPlannedWorkouts: !!checked
                  })
              "
            />
          </UFormField>

          <UFormField
            :label="t('apps_option_activities')"
            :description="t('apps_intervals_activities_desc', { provider: 'Intervals.icu' })"
          >
            <UCheckbox
              :model-value="intervalsIngestWorkouts"
              :label="t('apps_option_ingest_activities')"
              @update:model-value="
                (checked: any) => $emit('updateSetting', 'intervals', 'ingestWorkouts', !!checked)
              "
            />
          </UFormField>

          <UFormField
            :label="t('apps_option_wellness')"
            :description="t('apps_intervals_wellness_desc')"
          >
            <UCheckbox
              :model-value="isProviderSettingEnabled('intervals', 'ingestWellness')"
              :label="t('apps_option_ingest_wellness')"
              @update:model-value="
                (checked: any) => updateProviderSetting('intervals', 'ingestWellness', !!checked)
              "
            />
          </UFormField>

          <UFormField
            :label="t('apps_intervals_nutrition_label')"
            :description="t('apps_intervals_nutrition_desc')"
          >
            <UCheckbox
              :model-value="getProviderSettings('intervals')?.exportNutrition === true"
              :label="t('apps_intervals_nutrition_checkbox')"
              @update:model-value="
                (checked: any) =>
                  $emit('updateSetting', 'intervals', 'settings', {
                    ...getProviderSettings('intervals'),
                    exportNutrition: !!checked
                  })
              "
            />
          </UFormField>

          <UFormField
            :label="t('apps_intervals_sports_label')"
            :description="t('apps_intervals_sports_desc')"
          >
            <UCheckbox
              :model-value="
                getProviderSettings('intervals')?.autoSyncSportSettingsOnManualSync === true
              "
              :label="t('apps_intervals_sports_checkbox')"
              @update:model-value="
                (checked: any) =>
                  $emit('updateSetting', 'intervals', 'settings', {
                    ...getProviderSettings('intervals'),
                    autoSyncSportSettingsOnManualSync: !!checked
                  })
              "
            />
          </UFormField>

          <p class="text-xs text-muted">
            {{ t('apps_intervals_note') }}
          </p>
        </div>
      </template>

      <template #footer>
        <div class="flex justify-end">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                intervalsSettingsModalOpen = false
              }
            "
          >
            {{ t('apps_button_close') }}
          </UButton>
        </div>
      </template>
    </UModal>

    <UModal
      v-model:open="providerSettingsModalOpen"
      :title="selectedProviderSettings?.title"
      :description="selectedProviderSettings?.description"
    >
      <template #body>
        <div v-if="selectedProviderSettings" class="space-y-6 sm:min-w-[400px]">
          <UFormField
            v-for="option in selectedProviderOptions"
            :key="`${selectedProviderKey}-${option.key}`"
            :label="option.title"
            :description="option.description"
          >
            <template v-if="option.type === 'select'">
              <USelectMenu
                :model-value="getProviderOptionValue(selectedProviderKey, option)"
                :items="option.options || []"
                class="w-full"
                value-key="value"
                @update:model-value="
                  (value: any) =>
                    updateProviderOption(selectedProviderKey, option, value?.value ?? value)
                "
              />
            </template>
            <template v-else-if="option.type === 'switch'">
              <USwitch
                :model-value="getProviderOptionValue(selectedProviderKey, option)"
                :label="option.label"
                @update:model-value="
                  (checked: any) => updateProviderOption(selectedProviderKey, option, !!checked)
                "
              />
            </template>
            <template v-else>
              <UCheckbox
                :model-value="getProviderOptionValue(selectedProviderKey, option)"
                :label="option.label"
                @update:model-value="
                  (checked: any) => updateProviderOption(selectedProviderKey, option, !!checked)
                "
              />
            </template>
          </UFormField>

          <p class="text-xs text-muted">
            {{ t('apps_provider_note') }}
          </p>
        </div>
      </template>

      <template #footer>
        <div class="flex justify-end">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                providerSettingsModalOpen = false
              }
            "
          >
            {{ t('apps_button_close') }}
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { SERVER_MESSAGES } from '#shared/server-messages'
  import { GARMIN_HISTORY_NOT_SHARED_MESSAGE } from '#shared/garmin'
  import type { IntegrationStatus } from '~/utils/integrations'
  type ProviderSettingOption =
    | {
        key: string
        title: string
        description: string
        label: string
        target: 'root'
        type?: 'switch' | 'select'
        options?: { label: string; value: any }[]
      }
    | {
        key: string
        title: string
        description: string
        label: string
        target: 'settings'
        type?: 'switch' | 'select'
        options?: { label: string; value: any }[]
      }

  type ProviderSettingsDefinition = {
    provider: string
    title: string
    description: string
    options: ProviderSettingOption[]
  }

  const intervalsOauthEnabled = useRuntimeConfig().public.intervalsOauthEnabled !== false

  const props = defineProps<{
    intervalsConnected: boolean
    intervalsIngestWorkouts: boolean
    whoopConnected: boolean
    whoopIngestWorkouts: boolean
    ouraConnected: boolean
    ouraIngestWorkouts: boolean
    withingsConnected: boolean
    withingsIngestWorkouts: boolean
    yazioConnected: boolean
    fitbitConnected: boolean
    stravaConnected: boolean
    stravaIngestWorkouts: boolean
    rouvyConnected: boolean
    hevyConnected: boolean
    hevyIngestWorkouts: boolean
    liftosaurConnected: boolean
    liftosaurIngestWorkouts: boolean
    polarConnected: boolean
    polarIngestWorkouts: boolean
    garminConnected: boolean
    garminIngestWorkouts: boolean
    garminErrorMessage?: string | null
    ultrahumanConnected: boolean
    ultrahumanIngestWorkouts: boolean
    telegramConnected: boolean
    syncingProviders: Set<string>
    integrationSettings: Record<string, any>
    wahooConnected: boolean
    wahooIngestWorkouts: boolean
    /** Raw statuses, for failed connections and the time of the last sync. */
    integrations?: (IntegrationStatus & { lastSyncAt?: string | null })[]
  }>()

  const { t } = useTranslate('settings')
  const { signIn } = useAuth()
  const coachingStore = useCoachingStore()
  const { trackIntegrationConnectStart } = useAnalytics()
  const { formatRelativeTime } = useFormat()
  const advancedSyncModalOpen = ref(false)
  const advancedSyncProvider = ref<'intervals' | 'liftosaur'>('intervals')
  const advancedSyncProviderName = computed(() =>
    advancedSyncProvider.value === 'liftosaur' ? 'Liftosaur' : 'Intervals.icu'
  )
  const ultrahumanAdvancedSyncModalOpen = ref(false)
  const intervalsSettingsModalOpen = ref(false)
  const providerSettingsModalOpen = ref(false)
  const selectedProvider = ref<string | null>(null)
  const selectedDays = ref<number | undefined>()
  const emit = defineEmits<{
    disconnect: [provider: string]
    sync: [provider: string, days?: number]
    'sync-profile': [provider: string, restoreDeletedProfiles?: boolean]
    'connect-telegram': []
    updateSetting: [provider: string, setting: string, value: any]
  }>()

  const providerSettingsDefinitions = computed<Record<string, ProviderSettingsDefinition>>(() => ({
    whoop: {
      provider: 'whoop',
      title: t.value('apps_settings_title', { provider: 'WHOOP' }),
      description: t.value('apps_provider_choose_data', { provider: 'WHOOP' }),
      options: [
        {
          key: 'ingestWorkouts',
          title: t.value('apps_option_activities'),
          description: t.value('apps_provider_completed_workouts_desc', { provider: 'WHOOP' }),
          label: t.value('apps_option_ingest_activities'),
          target: 'root'
        },
        {
          key: 'ingestWellness',
          title: t.value('apps_option_wellness'),
          description: t.value('apps_provider_whoop_wellness_desc'),
          label: t.value('apps_option_ingest_wellness'),
          target: 'settings'
        }
      ]
    },
    oura: {
      provider: 'oura',
      title: t.value('apps_settings_title', { provider: 'Oura' }),
      description: t.value('apps_provider_choose_data', { provider: 'Oura' }),
      options: [
        {
          key: 'ingestWorkouts',
          title: t.value('apps_option_activities'),
          description: t.value('apps_provider_completed_workouts_desc', { provider: 'Oura' }),
          label: t.value('apps_option_ingest_activities'),
          target: 'root'
        },
        {
          key: 'ingestWellness',
          title: t.value('apps_option_wellness'),
          description: t.value('apps_provider_oura_wellness_desc'),
          label: t.value('apps_option_ingest_wellness'),
          target: 'settings'
        }
      ]
    },
    withings: {
      provider: 'withings',
      title: t.value('apps_settings_title', { provider: 'Withings' }),
      description: t.value('apps_provider_choose_data', { provider: 'Withings' }),
      options: [
        {
          key: 'ingestWorkouts',
          title: t.value('apps_option_activities'),
          description: t.value('apps_provider_withings_workouts_desc'),
          label: t.value('apps_option_ingest_activities'),
          target: 'root'
        },
        {
          key: 'ingestWellness',
          title: t.value('apps_option_wellness'),
          description: t.value('apps_provider_withings_wellness_desc'),
          label: t.value('apps_option_ingest_wellness'),
          target: 'settings'
        }
      ]
    },
    yazio: {
      provider: 'yazio',
      title: t.value('apps_settings_title', { provider: 'YAZIO' }),
      description: t.value('apps_provider_choose_data', { provider: 'YAZIO' }),
      options: [
        {
          key: 'ingestNutrition',
          title: t.value('apps_option_nutrition'),
          description: t.value('apps_provider_yazio_nutrition_desc'),
          label: t.value('apps_option_ingest_nutrition'),
          target: 'settings'
        }
      ]
    },
    fitbit: {
      provider: 'fitbit',
      title: t.value('apps_settings_title', { provider: 'Fitbit' }),
      description: t.value('apps_provider_choose_data', { provider: 'Fitbit' }),
      options: [
        {
          key: 'ingestNutrition',
          title: t.value('apps_option_nutrition'),
          description: t.value('apps_provider_fitbit_nutrition_desc'),
          label: t.value('apps_option_ingest_nutrition'),
          target: 'settings'
        }
      ]
    },
    strava: {
      provider: 'strava',
      title: t.value('apps_settings_title', { provider: 'Strava' }),
      description: t.value('apps_provider_choose_data', { provider: 'Strava' }),
      options: [
        {
          key: 'ingestWorkouts',
          title: t.value('apps_option_activities'),
          description: t.value('apps_intervals_activities_desc', { provider: 'Strava' }),
          label: t.value('apps_option_ingest_activities'),
          target: 'root'
        }
      ]
    },
    hevy: {
      provider: 'hevy',
      title: t.value('apps_settings_title', { provider: 'Hevy' }),
      description: t.value('apps_provider_choose_data', { provider: 'Hevy' }),
      options: [
        {
          key: 'ingestWorkouts',
          title: t.value('apps_option_activities'),
          description: t.value('apps_provider_strength_workouts_desc', { provider: 'Hevy' }),
          label: t.value('apps_option_ingest_activities'),
          target: 'root'
        }
      ]
    },
    liftosaur: {
      provider: 'liftosaur',
      title: t.value('apps_settings_title', { provider: 'Liftosaur' }),
      description: t.value('apps_provider_choose_data', { provider: 'Liftosaur' }),
      options: [
        {
          key: 'ingestWorkouts',
          title: t.value('apps_option_completed_workouts'),
          description: t.value('apps_provider_strength_workouts_desc', { provider: 'Liftosaur' }),
          label: t.value('apps_option_ingest_workouts'),
          target: 'root'
        },
        {
          key: 'ingestMeasurements',
          title: t.value('apps_option_body_measurements'),
          description: t.value('apps_provider_liftosaur_measurements_desc'),
          label: t.value('apps_option_ingest_measurements'),
          target: 'settings'
        }
      ]
    },
    polar: {
      provider: 'polar',
      title: t.value('apps_settings_title', { provider: 'Polar' }),
      description: t.value('apps_provider_choose_data', { provider: 'Polar' }),
      options: [
        {
          key: 'ingestWorkouts',
          title: t.value('apps_option_activities'),
          description: t.value('apps_provider_completed_workouts_desc', { provider: 'Polar' }),
          label: t.value('apps_option_ingest_activities'),
          target: 'root'
        },
        {
          key: 'ingestWellness',
          title: t.value('apps_option_wellness'),
          description: t.value('apps_provider_polar_wellness_desc'),
          label: t.value('apps_option_ingest_wellness'),
          target: 'settings'
        }
      ]
    },
    garmin: {
      provider: 'garmin',
      title: t.value('apps_settings_title', { provider: 'Garmin' }),
      description: t.value('apps_provider_choose_data', { provider: 'Garmin' }),
      options: [
        {
          key: 'ingestWorkouts',
          title: t.value('apps_option_activities'),
          description: t.value('apps_intervals_activities_desc', { provider: 'Garmin' }),
          label: t.value('apps_option_ingest_activities'),
          target: 'root'
        },
        {
          key: 'ingestWellness',
          title: t.value('apps_option_wellness'),
          description: t.value('apps_provider_garmin_wellness_desc'),
          label: t.value('apps_option_ingest_wellness'),
          target: 'settings'
        }
      ]
    },
    ultrahuman: {
      provider: 'ultrahuman',
      title: t.value('apps_settings_title', { provider: 'Ultrahuman' }),
      description: t.value('apps_provider_choose_data', { provider: 'Ultrahuman' }),
      options: [
        {
          key: 'ingestWellness',
          title: t.value('apps_option_wellness'),
          description: t.value('apps_provider_ultrahuman_wellness_desc'),
          label: t.value('apps_option_ingest_wellness'),
          target: 'settings'
        },
        {
          key: 'autoSync',
          title: t.value('apps_option_auto_sync'),
          description: t.value('apps_option_auto_sync_desc'),
          label: t.value('apps_option_enabled'),
          target: 'settings',
          type: 'switch'
        },
        {
          key: 'preferredSyncTime',
          title: t.value('apps_option_sync_time'),
          description: t.value('apps_option_sync_time_desc'),
          label: t.value('apps_option_select_time'),
          target: 'settings',
          type: 'select',
          options: Array.from({ length: 24 }, (_, i) => ({
            label: `${i.toString().padStart(2, '0')}:00`,
            value: `${i.toString().padStart(2, '0')}:00`
          }))
        }
      ]
    }
  }))

  const selectedProviderSettings = computed(() =>
    selectedProvider.value
      ? providerSettingsDefinitions.value[selectedProvider.value] || null
      : null
  )
  const selectedProviderKey = computed(() => selectedProviderSettings.value?.provider || '')
  const selectedProviderOptions = computed(() => selectedProviderSettings.value?.options || [])

  function openProviderSettings(provider: string) {
    selectedProvider.value = provider
    providerSettingsModalOpen.value = true
  }

  // Names this page, since next-auth otherwise returns to where the last sign-in went.
  function connectAccount(provider: 'intervals' | 'strava') {
    return signIn(provider, { callbackUrl: window.location.href, link: true })
  }

  function getProviderSettings(provider: string) {
    return props.integrationSettings?.[provider] || {}
  }

  function isProviderSettingEnabled(provider: string, key: 'ingestWellness' | 'ingestNutrition') {
    return getProviderSettings(provider)?.[key] !== false
  }

  function updateProviderSetting(
    provider: string,
    key: 'ingestWellness' | 'ingestNutrition',
    value: boolean
  ) {
    emit('updateSetting', provider, 'settings', {
      ...getProviderSettings(provider),
      [key]: value
    })
  }

  function getProviderOptionValue(provider: string, option: ProviderSettingOption) {
    if (option.target === 'root') {
      switch (provider) {
        case 'whoop':
          return props.whoopIngestWorkouts
        case 'oura':
          return props.ouraIngestWorkouts
        case 'withings':
          return props.withingsIngestWorkouts
        case 'polar':
          return props.polarIngestWorkouts
        case 'garmin':
          return props.garminIngestWorkouts
        case 'ultrahuman':
          return props.ultrahumanIngestWorkouts
        case 'hevy':
          return props.hevyIngestWorkouts
        case 'liftosaur':
          return props.liftosaurIngestWorkouts
        case 'strava':
          return props.stravaIngestWorkouts
        default:
          return true
      }
    }

    const settings = getProviderSettings(provider)
    const value = settings?.[option.key]

    if (value === undefined || value === null) {
      // Defaults for Ultrahuman
      if (provider === 'ultrahuman') {
        if (option.key === 'autoSync') return true
        if (option.key === 'preferredSyncTime') return '08:00'
        if (option.key === 'ingestWellness') return true
      }
      return false
    }

    return value
  }

  function updateProviderOption(provider: string, option: ProviderSettingOption, value: any) {
    if (option.target === 'root') {
      emit('updateSetting', provider, option.key, value)
    } else {
      emit('updateSetting', provider, 'settings', {
        ...getProviderSettings(provider),
        [option.key]: value
      })
    }
  }

  const intervalsActions = computed(() => [
    [
      {
        label: t.value('apps_action_sync_profile'),
        icon: 'i-ph-user-bold',
        onSelect: () => emit('sync-profile', 'intervals')
      },
      // Only offered after a sport profile was deleted, which syncs otherwise leave deleted.
      ...(getProviderSettings('intervals').deletedSportProfileIds?.length
        ? [
            {
              label: t.value('apps_action_restore_profiles'),
              icon: 'i-ph-arrow-u-up-left-bold',
              onSelect: () => emit('sync-profile', 'intervals', true)
            }
          ]
        : []),
      {
        label: t.value('apps_action_advanced_sync'),
        icon: 'i-ph-repeat-bold',
        onSelect: () => {
          advancedSyncProvider.value = 'intervals'
          advancedSyncModalOpen.value = true
        }
      },
      {
        label: t.value('apps_action_settings'),
        icon: 'i-ph-gear-six-bold',
        onSelect: () => {
          intervalsSettingsModalOpen.value = true
        }
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'intervals')
      }
    ]
  ])

  const wahooActions = computed(() => [
    [
      {
        label: t.value('apps_option_ingest_workouts'),
        type: 'checkbox' as const,
        checked: props.wahooIngestWorkouts,
        onUpdateChecked: (checked: boolean) =>
          emit('updateSetting', 'wahoo', 'ingestWorkouts', checked)
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'wahoo')
      }
    ]
  ])

  const whoopActions = computed(() => [
    [
      {
        label: t.value('apps_action_settings'),
        icon: 'i-ph-gear-six-bold',
        onSelect: () => openProviderSettings('whoop')
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'whoop')
      }
    ]
  ])

  const ouraActions = computed(() => [
    [
      {
        label: t.value('apps_action_settings'),
        icon: 'i-ph-gear-six-bold',
        onSelect: () => openProviderSettings('oura')
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'oura')
      }
    ]
  ])

  const withingsActions = computed(() => [
    [
      {
        label: t.value('apps_action_settings'),
        icon: 'i-ph-gear-six-bold',
        onSelect: () => openProviderSettings('withings')
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'withings')
      }
    ]
  ])

  const yazioActions = computed(() => [
    [
      {
        label: t.value('apps_action_settings'),
        icon: 'i-ph-gear-six-bold',
        onSelect: () => openProviderSettings('yazio')
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'yazio')
      }
    ]
  ])

  const fitbitActions = computed(() => [
    [
      {
        label: t.value('apps_action_settings'),
        icon: 'i-ph-gear-six-bold',
        onSelect: () => openProviderSettings('fitbit')
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'fitbit')
      }
    ]
  ])

  const hevyActions = computed(() => [
    [
      {
        label: t.value('apps_action_settings'),
        icon: 'i-ph-gear-six-bold',
        onSelect: () => openProviderSettings('hevy')
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'hevy')
      }
    ]
  ])

  const liftosaurActions = computed(() => [
    [
      {
        label: t.value('apps_action_advanced_sync'),
        icon: 'i-ph-repeat-bold',
        onSelect: () => {
          advancedSyncProvider.value = 'liftosaur'
          advancedSyncModalOpen.value = true
        }
      },
      {
        label: t.value('apps_action_settings'),
        icon: 'i-ph-gear-six-bold',
        onSelect: () => openProviderSettings('liftosaur')
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'liftosaur')
      }
    ]
  ])

  const stravaActions = computed(() => [
    [
      {
        label: t.value('apps_action_settings'),
        icon: 'i-ph-gear-six-bold',
        onSelect: () => openProviderSettings('strava')
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'strava')
      }
    ]
  ])

  const rouvyActions = computed(() => [
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'rouvy')
      }
    ]
  ])

  const polarActions = computed(() => [
    [
      {
        label: t.value('apps_action_settings'),
        icon: 'i-ph-gear-six-bold',
        onSelect: () => openProviderSettings('polar')
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'polar')
      }
    ]
  ])

  const garminActions = computed(() => [
    [
      {
        label: t.value('apps_action_settings'),
        icon: 'i-ph-gear-six-bold',
        onSelect: () => openProviderSettings('garmin')
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'garmin')
      }
    ]
  ])

  const ultrahumanActions = computed(() => [
    [
      {
        label: t.value('apps_action_advanced_sync'),
        icon: 'i-ph-repeat-bold',
        onSelect: () => {
          ultrahumanAdvancedSyncModalOpen.value = true
        }
      },
      {
        label: t.value('apps_action_settings'),
        icon: 'i-ph-gear-six-bold',
        onSelect: () => openProviderSettings('ultrahuman')
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'ultrahuman')
      }
    ]
  ])

  const telegramActions = computed(() => [
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'telegram')
      }
    ]
  ])

  const isStravaDisabled = computed(() => {
    const config = useRuntimeConfig()
    return config.public.stravaEnabled === false
  })

  const isWhoopDisabled = computed(() => {
    const hostname = import.meta.client ? window.location.hostname : useRequestURL().hostname
    return hostname === 'coachwatts.com' || hostname === 'www.coachwatts.com'
  })

  const AUTHORIZE_PROVIDERS = ['garmin', 'wahoo', 'polar', 'rouvy', 'ultrahuman']

  function connectService(provider: string) {
    trackIntegrationConnectStart(provider)
    if (provider === 'telegram') emit('connect-telegram')
    else if (provider === 'strava') connectAccount('strava')
    else if (provider === 'intervals' && intervalsOauthEnabled) connectAccount('intervals')
    else if (AUTHORIZE_PROVIDERS.includes(provider))
      navigateTo(`/api/integrations/${provider}/authorize`, { external: true })
    else navigateTo(`/connect-${provider}`)
  }

  const serviceGroups = computed(() => {
    const services = [
      { id: 'intervals', name: 'Intervals.icu', logo: 'intervals.png', actions: intervalsActions },
      {
        id: 'whoop',
        name: 'WHOOP',
        logo: 'whoop_square.svg',
        actions: whoopActions,
        disabled: isWhoopDisabled.value
      },
      { id: 'oura', name: 'Oura', logo: 'oura.svg', actions: ouraActions },
      {
        id: 'withings',
        name: 'Withings',
        logo: 'withings.png',
        contain: true,
        actions: withingsActions
      },
      { id: 'yazio', name: 'Yazio', logo: 'yazio_square.webp', actions: yazioActions },
      { id: 'fitbit', name: 'Fitbit', logo: 'fitbit_square.png', actions: fitbitActions },
      { id: 'hevy', name: 'Hevy', logo: 'hevy-icon.png', contain: true, actions: hevyActions },
      { id: 'liftosaur', name: 'Liftosaur', logo: 'liftosaur.svg', actions: liftosaurActions },
      {
        id: 'garmin',
        name: 'Garmin',
        logo: 'garmin_connect_128.png',
        actions: garminActions
      },
      { id: 'wahoo', name: 'Wahoo', logo: 'wahoo_logo_square.jpeg', actions: wahooActions },
      {
        id: 'polar',
        name: 'Polar',
        logo: 'polar_logo_square.png',
        contain: true,
        actions: polarActions
      },
      {
        id: 'strava',
        name: 'Strava',
        logo: 'strava.svg',
        actions: stravaActions,
        disabled: isStravaDisabled.value
      },
      {
        id: 'rouvy',
        name: 'ROUVY',
        logo: 'rouvy-symbol-rgb.svg',
        contain: true,
        actions: rouvyActions
      },
      {
        id: 'ultrahuman',
        name: 'Ultrahuman',
        logo: 'ultrahuman_logo.png',
        actions: ultrahumanActions
      },
      { id: 'telegram', name: 'Telegram', logo: '', actions: telegramActions }
    ].map((service) => {
      const connected = Boolean(props[`${service.id}Connected` as keyof typeof props])
      const status = props.integrations?.find((entry) => entry.provider === service.id)
      // Not "connected" to the server, but the athlete did set it up.
      const failed = !connected && status?.syncStatus === 'FAILED'
      return {
        ...service,
        // An outage can fail a sync while the connection still works, so offer both ways out.
        actions: failed
          ? [
              [
                {
                  label: t.value('apps_button_sync_now'),
                  icon: 'i-ph-arrows-clockwise-bold',
                  onSelect: () => emit('sync', service.id)
                }
              ],
              ...service.actions.value
            ]
          : service.actions.value,
        connected,
        failed,
        lastSyncAt: connected ? status?.lastSyncAt : null
      }
    })

    return [
      {
        title: t.value('apps_status_connected'),
        services: services.filter((service) => service.connected || service.failed)
      },
      {
        title: t.value('apps_more_services'),
        services: services.filter((service) => !service.connected && !service.failed)
      }
    ].filter((group) => group.services.length)
  })
</script>
