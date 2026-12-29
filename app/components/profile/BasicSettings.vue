<template>
  <div class="space-y-6 animate-fade-in">
    <!-- Personal Information Card -->
    <UCard :ui="profileSettingsCardUi">
      <template #header>
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 class="text-base font-semibold text-highlighted">
              {{ t('basic_personal_info_title') }}
            </h2>
            <p class="mt-1 text-sm text-muted">
              {{ t('basic_personal_info_description') }}
            </p>
          </div>
          <div class="flex shrink-0">
            <UButton
              icon="i-ph-arrows-clockwise-bold"
              size="sm"
              variant="outline"
              color="neutral"
              :loading="autodetecting"
              :label="t('basic_personal_info_autodetect')"
              class="w-full sm:w-auto justify-center"
              @click="
                () => {
                  void autodetectProfile()
                }
              "
            />
          </div>
        </div>
      </template>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
        <UFormField :label="t('basic_form_name')" name="name" required :error="errors.name">
          <UInput
            id="profile-name-input"
            v-model="localProfile.name"
            :placeholder="t('basic_form_name_placeholder')"
            class="w-full"
          />
        </UFormField>

        <UFormField :label="t('basic_form_email')" name="email" :help="t('basic_form_email_help')">
          <UInput id="profile-email-input" :model-value="email" disabled class="w-full bg-muted" />
        </UFormField>

        <UFormField :label="t('basic_form_sex')" name="sex">
          <USelectMenu
            v-model="localProfile.sex"
            :items="sexOptions"
            value-key="value"
            class="w-full"
            :ui="{ content: 'w-full min-w-[var(--reka-popper-anchor-width)]' }"
          />
        </UFormField>

        <UFormField :label="t('basic_form_dob')" name="dob" :error="errors.dob">
          <UInput
            id="profile-dob-input"
            v-model="dobValue"
            type="date"
            class="w-full"
            @update:model-value="(val) => (localProfile.dob = val)"
          />
        </UFormField>
      </div>
    </UCard>

    <!-- Body Metrics Card -->
    <UCard
      id="body-metrics"
      :ui="profileSettingsCardUi"
      :class="sectionHighlightClass('body-metrics')"
    >
      <template #header>
        <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div>
            <h2 class="text-base font-semibold text-highlighted">
              {{ t('basic_body_metrics_title') }}
            </h2>
            <p class="mt-1 text-sm text-muted">
              {{ t('basic_body_metrics_description') }}
            </p>
          </div>
          <UButton
            color="neutral"
            variant="outline"
            size="sm"
            class="w-full sm:w-auto justify-center"
            @click="
              () => {
                void emit('navigate', 'measurements')
              }
            "
          >
            {{ t('settings_tabs_measurements') }}
          </UButton>
        </div>
      </template>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div class="space-y-4">
          <div class="grid grid-cols-[minmax(0,1fr)_10rem] gap-4">
            <UFormField
              :label="t('basic_body_metrics_weight')"
              name="weight"
              :error="errors.weight"
            >
              <UInput
                id="profile-weight-input"
                v-model.number="localProfile.weight"
                type="number"
                step="0.1"
                class="w-full"
              >
                <template #trailing>
                  <span class="text-muted text-xs">{{
                    localProfile.weightUnits === 'Pounds' ? 'lbs' : 'kg'
                  }}</span>
                </template>
              </UInput>
            </UFormField>
            <UFormField :label="t('basic_body_metrics_units')" name="weightUnits">
              <USelectMenu
                v-model="localProfile.weightUnits"
                :items="weightUnitOptions"
                value-key="value"
                class="w-full"
                :ui="{ content: 'w-full min-w-[var(--reka-popper-anchor-width)]' }"
              />
            </UFormField>
          </div>

          <UBadge variant="soft" color="neutral">
            {{ effectiveWeightSummary }}
          </UBadge>
        </div>

        <div class="grid grid-cols-[minmax(0,1fr)_8.5rem] gap-4">
          <UFormField :label="t('basic_body_metrics_height')" name="height" :error="errors.height">
            <div v-if="localProfile.heightUnits === 'ft/in'" class="flex gap-2">
              <UInput
                id="profile-height-ft-input"
                v-model.number="heightFt"
                type="number"
                placeholder="ft"
                class="w-full"
                @update:model-value="syncHeightFromFtIn"
              >
                <template #trailing>
                  <span class="text-muted text-xs">ft</span>
                </template>
              </UInput>
              <UInput
                id="profile-height-in-input"
                v-model.number="heightIn"
                type="number"
                placeholder="in"
                class="w-full"
                @update:model-value="syncHeightFromFtIn"
              >
                <template #trailing>
                  <span class="text-muted text-xs">in</span>
                </template>
              </UInput>
            </div>
            <UInput
              v-else
              id="profile-height-cm-input"
              v-model.number="localProfile.height"
              type="number"
              class="w-full"
            >
              <template #trailing>
                <span class="text-muted text-xs">cm</span>
              </template>
            </UInput>
          </UFormField>
          <UFormField :label="t('basic_body_metrics_units')" name="heightUnits">
            <USelectMenu
              v-model="localProfile.heightUnits"
              :items="['cm', 'ft/in']"
              class="w-full"
              :ui="{ content: 'w-full min-w-[var(--reka-popper-anchor-width)]' }"
              @update:model-value="handleHeightUnitChange"
            />
          </UFormField>
        </div>
      </div>
    </UCard>

    <!-- Localization & Preferences Card -->
    <UCard :ui="profileSettingsCardUi">
      <template #header>
        <h2 class="text-base font-semibold text-highlighted">
          {{ t('basic_localization_title') }}
        </h2>
        <p class="mt-1 text-sm text-muted">
          {{ t('basic_localization_description') }}
        </p>
      </template>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
        <UFormField
          :label="t('basic_localization_ui_language')"
          name="uiLanguage"
          :help="t('basic_localization_ui_language_help')"
        >
          <USelectMenu
            v-model="localProfile.uiLanguage"
            :items="[
              { label: 'Deutsch', value: 'de' },
              { label: 'English', value: 'en' },
              { label: 'Español', value: 'es' },
              { label: 'Français', value: 'fr' },
              { label: 'Italiano', value: 'it' },
              { label: 'Magyar', value: 'hu' },
              { label: 'Nederlands', value: 'nl' },
              { label: 'Русский', value: 'ru' },
              { label: '日本語', value: 'ja' },
              { label: '中文', value: 'zh' }
            ]"
            value-key="value"
            class="w-full"
            :ui="{ content: 'w-full min-w-[var(--reka-popper-anchor-width)]' }"
          />
        </UFormField>

        <UFormField
          :label="t('basic_localization_ai_language')"
          name="language"
          :help="t('basic_localization_ai_language_help')"
        >
          <USelectMenu
            v-model="localProfile.language"
            :items="aiLanguages"
            value-key="value"
            class="w-full"
            :ui="{ content: 'w-full min-w-[var(--reka-popper-anchor-width)]' }"
          />
        </UFormField>

        <UFormField :label="t('basic_localization_timezone')" name="timezone">
          <USelectMenu
            v-model="localProfile.timezone"
            :items="timezones"
            class="w-full"
            :placeholder="t('basic_localization_timezone')"
            :ui="{ content: 'w-full min-w-[var(--reka-popper-anchor-width)]' }"
          />
        </UFormField>

        <UFormField :label="t('basic_localization_distance_units')" name="distanceUnits">
          <USelectMenu
            v-model="localProfile.distanceUnits"
            :items="distanceUnitOptions"
            value-key="value"
            class="w-full"
            :ui="{ content: 'w-full min-w-[var(--reka-popper-anchor-width)]' }"
          />
        </UFormField>

        <UFormField :label="t('basic_localization_temperature_units')" name="temperatureUnits">
          <USelectMenu
            v-model="localProfile.temperatureUnits"
            :items="temperatureUnitOptions"
            value-key="value"
            class="w-full"
            :ui="{ content: 'w-full min-w-[var(--reka-popper-anchor-width)]' }"
          />
        </UFormField>

        <UFormField
          :label="t('basic_training_default_start_time')"
          name="defaultWorkoutStartTime"
          :help="t('basic_training_default_start_time_help')"
        >
          <UInput v-model="localProfile.defaultWorkoutStartTime" type="time" class="w-full" />
        </UFormField>
      </div>
    </UCard>

    <!-- Privacy & Location Card -->
    <UCard :ui="profileSettingsCardUi">
      <template #header>
        <h2 class="text-base font-semibold text-highlighted">
          {{ t('basic_privacy_title') }}
        </h2>
        <p class="mt-1 text-sm text-muted">
          {{ t('basic_privacy_description') }}
        </p>
      </template>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
        <UFormField :label="t('basic_location_city')" name="city">
          <UInput
            v-model="localProfile.city"
            :placeholder="t('basic_location_city_placeholder')"
            class="w-full"
          />
        </UFormField>

        <UFormField :label="t('basic_location_state')" name="state">
          <UInput
            v-model="localProfile.state"
            :placeholder="t('basic_location_state_placeholder')"
            class="w-full"
          />
        </UFormField>

        <UFormField :label="t('basic_location_country')" name="country">
          <USelectMenu
            v-model="countryModel"
            :items="countriesWithLabel"
            label-key="label"
            :filter-fields="['name', 'code']"
            class="w-full"
            :search-input="{ placeholder: t('basic_location_country_search') }"
            :ui="{ content: 'w-full min-w-[var(--reka-popper-anchor-width)]' }"
          />
        </UFormField>

        <UFormField :label="t('basic_location_visibility')" name="visibility">
          <USelectMenu
            v-model="localProfile.visibility"
            :items="visibilityOptions"
            value-key="value"
            class="w-full"
            :ui="{ content: 'w-full min-w-[var(--reka-popper-anchor-width)]' }"
          />
        </UFormField>

        <UFormField
          :label="t('basic_privacy_team_visibility')"
          name="teamVisibility"
          :help="t('basic_privacy_team_visibility_help')"
        >
          <USelectMenu
            v-model="localProfile.teamVisibility"
            :items="teamVisibilityOptions"
            value-key="value"
            class="w-full"
            :ui="{ content: 'w-full min-w-[var(--reka-popper-anchor-width)]' }"
          />
        </UFormField>
      </div>
    </UCard>

    <!-- Login Methods Card -->
    <UCard :ui="profileSettingsCardUi">
      <template #header>
        <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 class="text-base font-semibold text-highlighted">
              {{ t('basic_login_methods_title') }}
            </h2>
            <p class="mt-1 text-sm text-muted">
              {{ t('basic_login_methods_description') }}
            </p>
          </div>
          <div class="flex min-w-0 flex-col items-start gap-1 sm:items-end">
            <span class="text-xs font-medium text-muted">{{
              t('basic_login_methods_athlete_id')
            }}</span>
            <div class="flex max-w-full items-center gap-2">
              <code
                class="min-w-0 truncate rounded bg-muted px-2 py-1 font-mono text-xs text-muted"
                >{{ modelValue.id }}</code
              >
              <UButton
                :aria-label="$t({ key: 'a11y_copy', ns: 'common' })"
                icon="i-ph-clipboard-bold"
                size="xs"
                color="neutral"
                variant="ghost"
                @click="
                  () => {
                    void copyUserId()
                  }
                "
              />
            </div>
          </div>
        </div>
      </template>

      <div class="divide-y divide-default">
        <div
          v-for="method in loginMethods"
          :key="method.id"
          class="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
        >
          <div class="flex min-w-0 flex-1 basis-56 items-center gap-4">
            <div
              class="w-10 h-10 shrink-0 rounded-lg flex items-center justify-center bg-default ring-1 ring-default overflow-hidden"
            >
              <img
                v-if="method.id === 'intervals'"
                src="/images/logos/intervals.png"
                :alt="t('basic_login_methods_logo_alt', { name: method.name })"
                class="w-full h-full object-cover"
              />
              <UIcon v-else :name="method.icon" class="w-6 h-6" :class="method.iconClass" />
            </div>
            <div class="min-w-0">
              <p class="font-semibold text-highlighted">{{ method.name }}</p>
              <div v-if="method.isConnected" class="flex flex-col">
                <p class="text-xs text-success font-medium">
                  {{ t('basic_login_methods_connected') }}
                  <span v-if="method.linkedAt" class="text-muted font-normal">
                    {{
                      t('basic_login_methods_linked_on', {
                        date: formatDateUTC(method.linkedAt, 'PPP')
                      })
                    }}
                  </span>
                </p>
              </div>
              <p v-else-if="method.needsReconnect" class="text-xs text-warning font-medium">
                {{ t('basic_login_methods_reconnect') }}
              </p>
              <p v-else-if="method.isIntegrated" class="text-xs text-muted">
                {{ t('basic_login_methods_linked') }}
              </p>
              <p v-else class="text-xs text-muted">
                {{ t('basic_login_methods_not_connected') }}
              </p>
            </div>
          </div>

          <div class="ml-auto flex shrink-0">
            <UButton
              v-if="!method.isConnected"
              color="neutral"
              variant="outline"
              size="sm"
              class="whitespace-nowrap"
              @click="
                () => {
                  void linkAccount(method.id)
                }
              "
            >
              {{
                method.isIntegrated
                  ? t('basic_login_methods_link_for_login')
                  : t('basic_login_methods_link_account')
              }}
            </UButton>
            <UBadge v-else color="success" variant="subtle" size="sm">
              {{ t('basic_login_methods_active') }}
            </UBadge>
          </div>
        </div>
      </div>
    </UCard>

    <!-- Save Button -->
    <div class="flex justify-end pt-4">
      <UButton
        :label="t('basic_save_button')"
        color="primary"
        size="lg"
        :loading="loading"
        @click="
          () => {
            void saveProfile()
          }
        "
      />
    </div>

    <!-- Autodetect Confirmation Modal -->
    <UModal
      v-model:open="showConfirmModal"
      :title="t('basic_confirm_title')"
      :description="t('basic_confirm_description')"
    >
      <template #body>
        <ul class="divide-y divide-default border border-default rounded-md">
          <li v-for="(value, key) in pendingDiffs" :key="key" class="p-3 text-sm">
            <div
              class="flex items-center justify-between"
              :class="{ 'mb-2': key === 'sportSettings' }"
            >
              <span class="font-medium text-default capitalize">
                {{ formatFieldName(key) }}
              </span>
              <div v-if="key !== 'sportSettings'" class="flex items-center gap-3">
                <div class="text-right">
                  <span class="block text-xs text-muted line-through mr-2">
                    {{ formatValue(key, modelValue[key]) }}
                  </span>
                </div>
                <div class="text-right font-semibold text-primary">
                  {{ formatValue(key, value) }}
                </div>
              </div>
            </div>

            <div v-if="key === 'sportSettings' && Array.isArray(value)" class="pl-4 space-y-2">
              <div
                v-for="sport in value"
                :key="sport.externalId"
                class="flex items-center gap-2 text-xs text-muted"
              >
                <UiSportIcon :type="sport.types[0]" size="xs" />
                <span class="font-medium text-default">{{ sport.types.join(', ') }}</span>
                <span v-if="sport.ftp" class="ml-auto">{{ sport.ftp }} W</span>
                <span v-if="sport.lthr" :class="{ 'ml-auto': !sport.ftp }"
                  >{{ sport.lthr }} bpm</span
                >
              </div>
            </div>
          </li>
        </ul>
      </template>

      <template #footer>
        <div class="flex justify-end gap-2">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                showConfirmModal = false
              }
            "
            >{{ t('basic_confirm_cancel') }}</UButton
          >
          <UButton
            color="primary"
            @click="
              () => {
                void confirmAutodetect()
              }
            "
            >{{ t('basic_confirm_apply') }}</UButton
          >
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
  import { toRaw } from 'vue'
  import { countries } from '~/utils/countries'
  import { cmToFtIn, formatHeight, ftInToCm, LBS_TO_KG } from '~/utils/metrics'
  import { measurementSourceLabel } from '~/utils/measurement-source'
  import { BODY_RANGES, isOutOfRange, isPossibleBirthDate } from '#shared/body-ranges'
  import { useTranslate } from '@tolgee/vue'
  import { LOGIN_LINK_QUERY, LOGIN_LINK_RESULTS, type LoginLinkResult } from '#shared/login-link'
  import { isDefaultLanguagePreference, uiLanguageFormValue } from '#shared/ui-locale'
  import { profileSettingsCardUi } from '~/utils/mobile-surface-ui'
  import { currentDateLocale } from '~/utils/date-locale'

  const { t } = useTranslate('profile')
  const tr = (key: string, fallback: string, params?: Record<string, any>) =>
    typeof t.value === 'function' ? t.value(key, params) : fallback

  const sexOptions = computed(() => [
    { label: tr('basic_sex_male', 'Male'), value: 'Male' },
    { label: tr('basic_sex_female', 'Female'), value: 'Female' },
    { label: tr('basic_sex_other', 'Other'), value: 'Other' }
  ])
  const weightUnitOptions = computed(() => [
    { label: tr('basic_unit_kilograms', 'Kilograms'), value: 'Kilograms' },
    { label: tr('basic_unit_pounds', 'Pounds'), value: 'Pounds' }
  ])
  const distanceUnitOptions = computed(() => [
    { label: tr('basic_unit_kilometers', 'Kilometers'), value: 'Kilometers' },
    { label: tr('basic_unit_miles', 'Miles'), value: 'Miles' }
  ])
  const temperatureUnitOptions = computed(() => [
    { label: 'Celsius', value: 'Celsius' },
    { label: 'Fahrenheit', value: 'Fahrenheit' }
  ])
  const visibilityOptions = computed(() => [
    { label: tr('basic_visibility_private', 'Private'), value: 'Private' },
    { label: tr('basic_visibility_public', 'Public'), value: 'Public' },
    { label: tr('basic_visibility_followers', 'Followers Only'), value: 'Followers Only' }
  ])
  const teamVisibilityOptions = computed(() => [
    { label: tr('basic_privacy_coaches_only', 'Coaches Only'), value: 'COACHES_ONLY' },
    { label: tr('basic_privacy_teammates', 'Teammates & Coaches'), value: 'TEAMMATES' }
  ])

  const props = defineProps<{
    modelValue: any
    email: string
    loading?: boolean
    highlightSections?: string[]
    focusSection?: string | null
    focusRequestId?: number
    /** Sent in a save whose answer never came: the server may hold either value. */
    unconfirmed?: string[]
    /** Those values as sent, so that a form opened again does not send the older ones. */
    unconfirmedValues?: Record<string, unknown>
  }>()

  const emit = defineEmits(['update:modelValue', 'autodetect', 'navigate'])
  const { formatDateUTC, timezone } = useFormat()
  const { signIn } = useAuth()
  const route = useRoute()
  const router = useRouter()

  const { $tolgee } = useNuxtApp()

  // modelValue holds weight in kg; the form shows it in the selected unit.
  function toFormProfile(profile: any) {
    const formProfile = { ...profile }
    formProfile.uiLanguage = uiLanguageFormValue(
      profile.uiLanguage,
      profile.language,
      $tolgee?.getLanguage()
    )
    if (formProfile.weight && formProfile.weightUnits === 'Pounds') {
      formProfile.weight = Number((formProfile.weight / LBS_TO_KG).toFixed(1))
    }
    return formProfile
  }

  const BASIC_PROFILE_FIELDS = [
    'name',
    'sex',
    'dob',
    'weight',
    'weightUnits',
    'height',
    'heightUnits',
    'uiLanguage',
    'language',
    'timezone',
    'distanceUnits',
    'temperatureUnits',
    'defaultWorkoutStartTime',
    'city',
    'state',
    'country',
    'visibility',
    'teamVisibility'
  ] as const

  // What the form showed when it was loaded: only fields changed since then are saved,
  // so that a form left open cannot undo a later change.
  let baseline: Record<string, unknown> = {}
  let followsActiveLocale = false
  const coachingStore = useCoachingStore()
  const impersonation = useCookie<{ impersonatedUserId?: string }>('auth.impersonation_meta')
  function loadFormProfile(profile: any) {
    followsActiveLocale = isDefaultLanguagePreference(profile.uiLanguage, profile.language)
    const formProfile = toFormProfile(profile)
    baseline = pickBasicProfilePayload(formProfile)
    return formProfile
  }

  const localProfile = ref(loadFormProfile(props.modelValue))

  /** Puts values that the server has not confirmed over those of the loaded profile. */
  function applyUnsaved(edits: Record<string, unknown>) {
    // Restored values are already in the selected unit, just like a freshly loaded profile.
    if ('weightUnits' in edits) {
      localProfile.value = {
        ...localProfile.value,
        weight: loadedWeight(edits.weightUnits),
        ...edits
      }
    } else {
      Object.assign(localProfile.value, edits)
    }
  }
  applyUnsaved(props.unconfirmedValues ?? {})

  const { public: publicConfig } = useRuntimeConfig()
  const intervalsOauthEnabled = publicConfig.intervalsOauthEnabled !== false
  const appleSignInEnabled = Boolean(publicConfig.appleSignInEnabled)

  const loginMethods = computed(() => {
    const accounts = props.modelValue?.accounts || []
    const integrations = props.modelValue?.integrations || []
    const signInState = (provider: string) => {
      const linked = accounts.filter((a: any) => a.provider === provider)
      const active = linked.find((a: any) => !a.confirmationRequired)
      return {
        isConnected: Boolean(active),
        needsReconnect: !active && linked.length > 0,
        linkedAt: active?.createdAt
      }
    }

    return [
      {
        id: 'apple',
        name: 'Apple',
        icon: 'i-simple-icons-apple',
        iconClass: 'text-highlighted',
        ...signInState('apple'),
        isIntegrated: false,
        isAvailable: appleSignInEnabled
      },
      {
        id: 'google',
        name: 'Google',
        icon: 'i-simple-icons-google',
        iconClass: 'text-highlighted',
        ...signInState('google'),
        isIntegrated: false, // Google is login-only for now
        isAvailable: true
      },
      {
        id: 'strava',
        name: 'Strava',
        icon: 'i-simple-icons-strava',
        iconClass: 'text-[#FC4C02]',
        ...signInState('strava'),
        isIntegrated: integrations.some((i: any) => i.provider === 'strava'),
        isAvailable: true
      },
      {
        id: 'intervals',
        name: 'Intervals.icu',
        icon: 'i-ph-calendar-dots-bold',
        iconClass: 'text-primary',
        ...signInState('intervals'),
        isIntegrated: integrations.some((i: any) => i.provider === 'intervals'),
        isAvailable: intervalsOauthEnabled
      }
    ].filter((method) => method.isAvailable || method.isConnected)
  })

  function copyUserId() {
    if (import.meta.client) {
      navigator.clipboard.writeText(props.modelValue.id)
      toast.add({
        title: tr('basic_toast_copied_title', 'Copied'),
        description: tr('basic_toast_copied_desc', 'Internal Athlete ID copied to clipboard.'),
        color: 'success'
      })
    }
  }

  function linkAccount(provider: string) {
    signIn(provider, { callbackUrl: window.location.href, link: true })
  }

  const loginLinkMessages = computed<Record<LoginLinkResult, string>>(() => ({
    linked: tr(
      'basic_login_methods_result_linked',
      'Your Apple account is linked. You can now sign in with it.'
    ),
    'in-use': tr(
      'basic_login_methods_result_in_use',
      'This login is already linked to another Coach Watts account, so nothing was changed. Sign in with it to use that account.'
    ),
    'acting-as': tr(
      'basic_login_methods_result_acting_as',
      "You are viewing someone else's account. Switch back to your own account to link a login."
    ),
    failed: tr('basic_login_methods_result_failed', 'The login was not linked. Please try again.')
  }))

  onMounted(() => {
    const { [LOGIN_LINK_QUERY]: value, ...query } = route.query
    const result = LOGIN_LINK_RESULTS.find((item) => item === value)
    if (!result) return
    toast.add({
      title: tr('basic_login_methods_title', 'Login Methods'),
      description: loginLinkMessages.value[result],
      color: result === 'linked' ? 'success' : 'error',
      duration: 10_000
    })
    void router.replace({ query })
  })

  // Imperial Height state
  const heightFt = ref<number | ''>('')
  const heightIn = ref<number | ''>('')

  function initializeHeightInputs() {
    if (localProfile.value.heightUnits !== 'ft/in') return
    if (!localProfile.value.height) {
      heightFt.value = ''
      heightIn.value = ''
    } else {
      const { ft, in: inches } = cmToFtIn(localProfile.value.height)
      heightFt.value = ft
      heightIn.value = inches
    }
  }
  // The prop watcher only runs on later changes; a remount needs this.
  initializeHeightInputs()

  // A save sent from an earlier form can fail after this one has opened
  watch(
    () => props.unconfirmedValues,
    (values, before) => {
      // Only what was sent just now: the others can have been edited here since
      const sent = Object.entries(values ?? {}).filter(([key, value]) => before?.[key] !== value)
      if (sent.length === 0) return
      const edits = Object.fromEntries(sent)
      if ('weightUnits' in edits && values && 'weight' in values) edits.weight = values.weight
      applyUnsaved(edits)
      dobValue.value = toDateInputValue(localProfile.value.dob)
      initializeHeightInputs()
    }
  )

  function syncHeightFromFtIn() {
    const empty = (v: unknown) => v == null || v === ''
    localProfile.value.height =
      empty(heightFt.value) && empty(heightIn.value)
        ? null
        : ftInToCm(heightFt.value || 0, heightIn.value || 0)
  }

  function handleHeightUnitChange(newUnits: string) {
    if (newUnits === 'ft/in') {
      initializeHeightInputs()
    }
  }

  // Handle weight unit conversion when user switches units manually
  // Switching straight back restores the earlier number, since rounding twice can move it.
  let lastConversion: { from: number; to: number } | null = null
  watch(
    () => [localProfile.value, localProfile.value.weightUnits] as const,
    ([profile, newUnits], [oldProfile, oldUnits]) => {
      // A replaced profile (prop update) is already in its own unit.
      if (profile !== oldProfile) {
        lastConversion = null
        return
      }
      const weight = localProfile.value.weight
      if (!weight || newUnits === oldUnits) return

      let converted: number
      if (lastConversion && lastConversion.to === weight) {
        converted = lastConversion.from
      } else if (newUnits === 'Pounds' && oldUnits === 'Kilograms') {
        converted = Number((weight / LBS_TO_KG).toFixed(1))
      } else if (newUnits === 'Kilograms' && oldUnits === 'Pounds') {
        converted = Number((weight * LBS_TO_KG).toFixed(1))
      } else {
        return
      }
      lastConversion = { from: weight, to: converted }
      localProfile.value.weight = converted
    }
  )

  const toDateInputValue = (date: string | Date | null | undefined) => {
    if (!date) return ''
    return formatDateUTC(date, 'yyyy-MM-dd')
  }

  const dobValue = ref(toDateInputValue(localProfile.value.dob))
  const effectiveWeightLabel = computed(() => {
    const source = localProfile.value.effectiveWeightSource?.source
    return source ? measurementSourceLabel(source, (key) => tr(key, source)) : ''
  })
  const effectiveWeightDate = computed(() => {
    const value = localProfile.value.effectiveWeightSource?.date
    // A weighing has a time of its own; a wellness day is stored as UTC midnight
    return value ? formatStoredDay(value, timezone.value, 'yyyy-MM-dd') : ''
  })
  const formattedEffectiveWeight = computed(() => {
    const effectiveWeight = localProfile.value.effectiveWeight
    if (!effectiveWeight) return tr('basic_not_set', 'Not set')

    if (localProfile.value.weightUnits === 'Pounds') {
      return `${formatNumber(effectiveWeight / LBS_TO_KG, 1)} lbs`
    }

    return `${formatNumber(effectiveWeight, 1)} kg`
  })

  const effectiveWeightSummary = computed(() => {
    const weight = formattedEffectiveWeight.value
    const source = effectiveWeightLabel.value
    const date = effectiveWeightDate.value
    const suffix = source && date ? '' : source ? '_source' : date ? '_date' : '_only'
    return tr(
      `basic_body_metrics_effective_weight${suffix}`,
      `Current effective weight: ${weight}`,
      { weight, source, date }
    )
  })

  // What was typed and not saved yet, exactly as typed. A value and its unit stay together.
  function unsavedEdits() {
    const keys = new Set(Object.keys(changedFields().changes))
    if (keys.has('height')) keys.add('heightUnits')
    if (keys.has('weight')) keys.add('weightUnits')
    return Object.fromEntries([...keys].map((key) => [key, localProfile.value[key]]))
  }

  watch(
    () => props.modelValue,
    (newVal) => {
      // The form is locked while it saves, so what arrives then is the saved profile.
      // A background refresh at any other time must not replace what was typed.
      const edits = props.loading ? {} : unsavedEdits()
      localProfile.value = loadFormProfile(newVal)
      applyUnsaved(edits)
      dobValue.value = toDateInputValue(localProfile.value.dob)
      initializeHeightInputs()
    },
    { deep: true }
  )

  const timezones = Intl.supportedValuesOf('timeZone')
  const autodetecting = ref(false)
  const toast = useToast()

  const countryModel = computed({
    get: () => countriesWithLabel.value.find((c) => c.code === localProfile.value.country),
    set: (val: any) => {
      localProfile.value.country = val?.code
    }
  })

  const countriesWithLabel = computed(() => {
    // `t` changes with the interface language; `currentDateLocale` alone is not reactive.
    void t.value
    const language = currentDateLocale().code
    const names = new Intl.DisplayNames([language], { type: 'region', fallback: 'none' })

    return countries
      .map((c) => {
        const name = names.of(c.code) || c.name
        return { ...c, name, label: `${c.flag} ${name}` }
      })
      .sort((a, b) => a.name.localeCompare(b.name, language))
  })

  const aiLanguages = computed(() => {
    void t.value
    return aiLanguageItems(currentDateLocale().code, localProfile.value.language)
  })

  const showConfirmModal = ref(false)
  const pendingDiffs = ref<any>({})
  const pendingDetectedProfile = ref<any>({})

  async function autodetectProfile() {
    autodetecting.value = true
    try {
      const response: any = await $fetch<any, string & {}>('/api/profile/autodetect', {
        method: 'POST',
        query: { weightUnit: 'kg' }
      })

      if (response.success && response.diff && Object.keys(response.diff).length > 0) {
        pendingDiffs.value = response.diff
        pendingDetectedProfile.value = response.detected

        if (Object.keys(pendingDiffs.value).length > 0) {
          showConfirmModal.value = true
        } else {
          toast.add({
            title: tr('basic_toast_no_updates_title', 'No Updates Found'),
            description: tr(
              'basic_toast_no_updates_desc',
              'Your profile is already in sync with connected apps.'
            ),
            color: 'neutral'
          })
        }
      } else {
        toast.add({
          title: tr('basic_toast_no_updates_title', 'No Updates Found'),
          description:
            response.message ||
            tr(
              'basic_toast_no_updates_desc',
              'Your profile is already in sync with connected apps.'
            ),
          color: 'neutral'
        })
      }
    } catch (error: any) {
      toast.add({
        title: tr('basic_toast_autodetect_failed_title', 'Autodetect Failed'),
        description:
          error.message || tr('basic_toast_autodetect_failed_desc', 'Failed to sync with apps.'),
        color: 'error'
      })
    } finally {
      autodetecting.value = false
    }
  }

  // Detected and saved weights are in kg
  function weightInFormUnit(kg: number) {
    return localProfile.value.weightUnits === 'Pounds' ? Number((kg / LBS_TO_KG).toFixed(1)) : kg
  }

  function confirmAutodetect() {
    Object.assign(localProfile.value, pendingDiffs.value)
    if (pendingDiffs.value.weight) {
      localProfile.value.weight = weightInFormUnit(pendingDiffs.value.weight)
    }
    if (pendingDiffs.value.dob) {
      dobValue.value = toDateInputValue(pendingDiffs.value.dob)
    }
    emit('autodetect', pendingDetectedProfile.value)
    showConfirmModal.value = false
  }

  function formatFieldName(key: string | number) {
    const k = String(key)
    if (k === 'hrZones') return tr('basic_field_hr_zones', 'Heart Rate Zones')
    if (k === 'powerZones') return tr('basic_field_power_zones', 'Power Zones')
    if (k === 'sportSettings') return tr('basic_field_sport_settings', 'Sport Specific Settings')
    if (k === 'restingHr') return tr('basic_personal_info_resting_hr', 'Resting HR')
    if (k === 'maxHr') return tr('basic_personal_info_max_hr', 'Max HR')
    if (k === 'lthr') return 'LTHR'
    if (k === 'ftp') return 'FTP'
    return k.charAt(0).toUpperCase() + k.slice(1).replace(/([A-Z])/g, ' $1')
  }

  function formatValue(key: string | number, value: any) {
    if (value === null || value === undefined) return tr('basic_not_set', 'Not set')
    if (key === 'weight') {
      const unit = localProfile.value.weightUnits === 'Pounds' ? 'lbs' : 'kg'
      return `${formatNumber(weightInFormUnit(value), 1)} ${unit}`
    }
    if (key === 'restingHr' || key === 'maxHr' || key === 'lthr') {
      return `${value} bpm`
    }
    if (key === 'ftp') {
      return `${value} W`
    }
    if (key === 'hrZones' || key === 'powerZones') {
      const count = (value as any[]).length
      return tr('basic_value_zones', `${count} zones`, { count })
    }
    if (key === 'sportSettings') {
      const types = (value as any[]).flatMap((s) => s.types).filter(Boolean)
      const uniqueTypes = [...new Set(types)].slice(0, 3)
      const remainder = types.length - uniqueTypes.length

      let label = uniqueTypes.join(', ')
      if (remainder > 0) {
        label += ` ${tr('basic_value_more', `+${remainder} more`, { count: remainder })}`
      }

      const count = (value as any[]).length
      return tr('basic_value_sports', `${count} sports (${label})`, { count, list: label })
    }
    return value
  }

  function sanitizeOptionalNumber(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null
    if (typeof value === 'number' && Number.isFinite(value)) return value
    return null
  }

  function pickBasicProfilePayload(profile: Record<string, unknown>) {
    const payload: Record<string, unknown> = {}

    for (const key of BASIC_PROFILE_FIELDS) {
      if (key in profile) {
        payload[key] = toRaw(profile[key])
      }
    }

    payload.weight = sanitizeOptionalNumber(payload.weight)
    payload.height = sanitizeOptionalNumber(payload.height)

    if (typeof payload.name === 'string') payload.name = payload.name.trim()
    for (const key of ['name', 'dob', 'city', 'state', 'country'] as const) {
      if (payload[key] === '') payload[key] = null
    }

    return payload
  }

  function sectionHighlightClass(sectionId: string) {
    return props.highlightSections?.includes(sectionId)
      ? 'ring-2 ring-warning/25 ring-offset-2 ring-offset-white dark:ring-offset-gray-950 transition-shadow'
      : ''
  }

  function scrollToSection(sectionId: string) {
    nextTick(() => {
      document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    })
  }

  watch(
    () => [props.focusSection, props.focusRequestId] as const,
    ([section]) => {
      if (section === 'body-metrics') scrollToSection('body-metrics')
    },
    { immediate: true }
  )

  // Showing an untouched weight in another unit is not an edit, so the loaded weight is compared in
  // the unit that the form shows now.
  function loadedWeight(units: unknown) {
    const weight = baseline.weight as number | null | undefined
    if (!weight || units === baseline.weightUnits) return weight
    return Number((units === 'Pounds' ? weight / LBS_TO_KG : weight * LBS_TO_KG).toFixed(1))
  }

  function changedFields() {
    const current = pickBasicProfilePayload(localProfile.value)
    const changes = Object.fromEntries(
      Object.entries(current).filter(
        ([key, value]) =>
          props.unconfirmed?.includes(key) ||
          value !== (key === 'weight' ? loadedWeight(current.weightUnits) : baseline[key])
      )
    )
    // A new AI language makes the stored pair an explicit choice, which must keep the interface
    // language that the form shows. Someone else's interface is not known here.
    const isActingForOther =
      coachingStore.isCoachingMode || Boolean(impersonation.value?.impersonatedUserId)
    if ('language' in changes && followsActiveLocale && !isActingForOther) {
      changes.uiLanguage = current.uiLanguage
    }
    return { current, changes }
  }

  // Shown from the first attempt to save, and gone as soon as the value is right. An old value
  // that was not touched never stops the rest from being saved.
  const showErrors = ref(false)
  type FieldErrors = { name?: string; dob?: string; weight?: string; height?: string }
  const errors = computed<FieldErrors>(() => (showErrors.value ? findErrors() : {}))

  function findErrors() {
    const { current, changes } = changedFields()
    const range = (min: string, max: string) =>
      tr('basic_error_range', `Enter a value between ${min} and ${max}.`, { min, max })
    const found: FieldErrors = {}

    if ('name' in changes && !changes.name) found.name = tr('basic_error_name', 'Enter your name.')
    const today = new Date().toISOString().slice(0, 10)
    if (typeof changes.dob === 'string' && !isPossibleBirthDate(changes.dob.slice(0, 10), today)) {
      found.dob = tr('basic_error_dob', 'This date of birth cannot be right. Check the year.')
    }

    const { weight, height } = BODY_RANGES
    if (changes.weight != null) {
      const isPounds = current.weightUnits === 'Pounds'
      const kg = Number(changes.weight) * (isPounds ? LBS_TO_KG : 1)
      if (isOutOfRange('weight', kg)) {
        found.weight = isPounds
          ? range(
              `${Math.ceil(weight.min / LBS_TO_KG)} lbs`,
              `${Math.floor(weight.max / LBS_TO_KG)} lbs`
            )
          : range(`${weight.min} kg`, `${weight.max} kg`)
      }
    }
    if (isOutOfRange('height', changes.height)) {
      found.height =
        current.heightUnits === 'ft/in'
          ? range(
              formatHeight(Math.ceil(height.min / 2.54) * 2.54, 'ft/in'),
              formatHeight(Math.floor(height.max / 2.54) * 2.54, 'ft/in')
            )
          : range(`${height.min} cm`, `${height.max} cm`)
    }
    return found
  }

  function saveProfile() {
    showErrors.value = true
    const field = (['name', 'dob', 'weight', 'height'] as const).find((key) => errors.value[key])
    if (field) {
      document.querySelector<HTMLElement>(`input[id^="profile-${field}-"]`)?.focus()
      return
    }
    showErrors.value = false

    const { current, changes } = changedFields()
    // A measurement is meaningless without its unit
    if ('weight' in changes) changes.weightUnits = current.weightUnits
    if ('height' in changes) changes.heightUnits = current.heightUnits
    emit('update:modelValue', changes)
  }
</script>

<style scoped>
  .animate-fade-in {
    animation: fadeIn 0.2s ease-in-out;
  }

  @keyframes fadeIn {
    from {
      opacity: 0;
      transform: translateY(5px);
    }

    to {
      opacity: 1;
      transform: translateY(0);
    }
  }
</style>
