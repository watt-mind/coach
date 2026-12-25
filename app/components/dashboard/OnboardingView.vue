<template>
  <div v-if="status" class="space-y-8">
    <div class="grid items-center gap-x-10 gap-y-6 sm:grid-cols-2">
      <div class="space-y-3 max-sm:order-last">
        <h1 class="text-2xl font-semibold tracking-tight text-highlighted sm:text-3xl">
          {{ heroTitle }}
        </h1>
        <p class="max-w-prose text-base text-toned">
          {{ heroDescription }}
        </p>
      </div>
      <DashboardOnboardingIllustration class="mx-auto max-w-60 sm:max-w-md" />
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
      <div class="lg:col-span-2 space-y-6">
        <UCard v-if="showImportPanel">
          <div class="space-y-4">
            <div class="flex items-start gap-3">
              <UIcon
                v-if="status.importState === 'importing'"
                name="i-ph-circle-notch-bold"
                class="w-6 h-6 text-muted animate-spin shrink-0 mt-1"
              />
              <UIcon
                v-else-if="status.importState === 'failed'"
                name="i-ph-warning-bold"
                class="w-6 h-6 text-error shrink-0 mt-1"
              />
              <UIcon
                v-else
                name="i-ph-check-circle-bold"
                class="w-6 h-6 text-success shrink-0 mt-1"
              />
              <div>
                <h2 class="text-base font-semibold text-highlighted">
                  {{ importPanelTitle }}
                </h2>
                <p class="text-sm text-toned mt-1">
                  {{ importPanelDescription }}
                </p>
              </div>
            </div>

            <div class="flex flex-wrap gap-3">
              <UButton
                v-if="status.importState === 'failed'"
                color="primary"
                icon="i-ph-arrows-clockwise-bold"
                @click="emit('sync')"
              >
                {{ t('setup_progress_retry_sync') }}
              </UButton>
              <UButton color="neutral" variant="outline" to="/settings/apps">
                {{ t('setup_connect_another') }}
              </UButton>
            </div>
          </div>
        </UCard>

        <UCard v-else>
          <div class="space-y-6">
            <section v-for="group in providerGroups" :key="group.titleKey">
              <h2 class="text-base font-semibold text-highlighted">{{ t(group.titleKey) }}</h2>
              <ul class="mt-1 grid gap-x-8 md:grid-cols-2">
                <li
                  v-for="provider in group.providers"
                  :key="provider.id"
                  class="flex items-center gap-3 border-b border-muted py-3"
                >
                  <span
                    class="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white ring-1 ring-default"
                  >
                    <img
                      :src="provider.logo"
                      alt=""
                      width="40"
                      height="40"
                      loading="lazy"
                      decoding="async"
                      :class="provider.padded ? 'size-7 object-contain' : 'size-full object-cover'"
                    />
                  </span>
                  <div class="min-w-0 flex-1">
                    <h3 class="text-sm font-semibold text-highlighted">{{ provider.label }}</h3>
                    <p class="text-xs text-muted">{{ provider.description }}</p>
                  </div>
                  <UButton
                    color="neutral"
                    variant="outline"
                    size="sm"
                    class="shrink-0"
                    :aria-label="`${t('connect_button')}: ${provider.label}`"
                    @click="connect(provider)"
                  >
                    {{ t('connect_button') }}
                  </UButton>
                </li>
              </ul>
            </section>
          </div>
        </UCard>

        <UCard>
          <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 class="text-base font-semibold text-highlighted">{{ t('fallback_title') }}</h2>
              <p class="text-sm text-toned mt-1">{{ t('fallback_desc') }}</p>
            </div>
            <div class="flex flex-wrap gap-2">
              <UButton
                to="/workouts/upload"
                color="neutral"
                variant="outline"
                icon="i-ph-upload-simple-bold"
              >
                {{ t('fallback_upload_fit') }}
              </UButton>
              <UButton color="neutral" variant="ghost" @click="emit('connect-later')">
                {{ t('fallback_connect_later') }}
              </UButton>
            </div>
          </div>
        </UCard>
      </div>

      <div class="lg:col-span-1">
        <UCard class="sticky top-4">
          <template #header>
            <h2 class="text-base font-semibold text-highlighted">
              {{ t('getting_started_header') }}
            </h2>
          </template>
          <DashboardOnboardingChecklist :steps="status.steps" />
        </UCard>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import type { OnboardingStatus } from '#shared/onboarding-status'

  const props = defineProps<{
    status: OnboardingStatus
  }>()

  const emit = defineEmits<{
    sync: []
    'connect-later': []
  }>()

  const { t } = useTranslate('onboarding')
  const { t: ts } = useTranslate('settings')
  const { signIn } = useAuth()
  const { trackSetupHubViewed, trackIntegrationConnectStart } = useAnalytics()

  onMounted(() => {
    trackSetupHubViewed({
      currentStep: props.status.currentStep,
      resume: props.status.hasIntegration || props.status.hasAnyData,
      signupMethod: props.status.signupMethod
    })
  })

  const showImportPanel = computed(
    () =>
      props.status.hasIntegration &&
      (props.status.importState === 'importing' ||
        props.status.importState === 'failed' ||
        props.status.importState === 'empty' ||
        (props.status.signupMethod !== 'google' && !props.status.hasUsableData))
  )

  const heroTitle = computed(() => {
    if (showImportPanel.value) return t.value('import_hero_title')
    if (props.status.signupMethod === 'google') return t.value('google_signup_title')
    return t.value('welcome_title')
  })

  const heroDescription = computed(() => {
    if (showImportPanel.value) return t.value('import_hero_desc')
    if (props.status.signupMethod === 'google') return t.value('google_signup_desc')
    return t.value('welcome_description')
  })

  const importPanelTitle = computed(() => {
    if (props.status.importState === 'failed') return t.value('setup_progress_failed_title')
    if (props.status.importState === 'empty') return t.value('setup_progress_empty_title')
    return t.value('setup_progress_importing_title')
  })

  const importPanelDescription = computed(() => {
    if (props.status.importErrorMessage) return props.status.importErrorMessage
    if (props.status.importState === 'empty') return t.value('setup_progress_empty_desc')
    if (props.status.importState === 'failed') return t.value('setup_progress_failed_desc')
    return t.value('setup_progress_importing_desc')
  })

  type Provider = {
    id: string
    label: string
    description: string
    logo: string
    /** The picture is a bare mark, not a full app tile. */
    padded?: boolean
    path?: string
    /** Starts at the service itself, without a page of ours in between. */
    external?: boolean
  }

  const config = useRuntimeConfig()

  // WHOOP takes no new connections on the live site.
  const isWhoopDisabled = computed(() => {
    const hostname = import.meta.client ? window.location.hostname : useRequestURL().hostname
    return hostname === 'coachwatts.com' || hostname === 'www.coachwatts.com'
  })

  const authorizePath = (id: string) => `/api/integrations/${id}/authorize`

  const providerGroups = computed<{ titleKey: string; providers: Provider[] }[]>(() => {
    const training: Provider[] = [
      {
        id: 'garmin',
        label: 'Garmin',
        description: t.value('garmin_description'),
        logo: '/images/logos/garmin_connect_128.png',
        path: authorizePath('garmin'),
        external: true
      },
      {
        id: 'intervals',
        label: 'Intervals.icu',
        description: ts.value('apps_card_intervals_desc'),
        logo: '/images/logos/intervals.png'
      },
      {
        id: 'strava',
        label: 'Strava',
        description: ts.value('apps_card_strava_desc'),
        logo: '/images/logos/strava.svg',
        padded: true,
        path: '/connect-strava'
      },
      {
        id: 'wahoo',
        label: 'Wahoo',
        description: ts.value('apps_card_wahoo_desc'),
        logo: '/images/logos/wahoo_logo_square.jpeg',
        path: authorizePath('wahoo'),
        external: true
      },
      {
        id: 'polar',
        label: 'Polar',
        description: ts.value('apps_card_polar_desc'),
        logo: '/images/logos/polar_logo_square.png',
        path: authorizePath('polar'),
        external: true
      },
      {
        id: 'rouvy',
        label: 'ROUVY',
        description: ts.value('apps_card_rouvy_desc'),
        logo: '/images/logos/rouvy-symbol-rgb.svg',
        padded: true,
        path: authorizePath('rouvy'),
        external: true
      },
      {
        id: 'hevy',
        label: 'Hevy',
        description: ts.value('apps_card_hevy_desc'),
        logo: '/images/logos/hevy-icon.png',
        path: '/connect-hevy'
      },
      {
        id: 'liftosaur',
        label: 'Liftosaur',
        description: ts.value('apps_card_liftosaur_desc'),
        logo: '/images/logos/liftosaur.svg',
        padded: true,
        path: '/connect-liftosaur'
      }
    ]
    const recovery: Provider[] = [
      {
        id: 'oura',
        label: 'Oura',
        description: ts.value('apps_card_oura_desc'),
        logo: '/images/logos/oura.svg',
        padded: true,
        path: '/connect-oura'
      },
      {
        id: 'whoop',
        label: 'WHOOP',
        description: ts.value('apps_card_whoop_desc'),
        logo: '/images/logos/whoop_square.svg',
        path: '/connect-whoop'
      },
      {
        id: 'withings',
        label: 'Withings',
        description: ts.value('apps_card_withings_desc'),
        logo: '/images/logos/withings.png',
        padded: true,
        path: '/connect-withings'
      },
      {
        id: 'ultrahuman',
        label: 'Ultrahuman',
        description: ts.value('apps_card_ultrahuman_desc'),
        logo: '/images/logos/ultrahuman_logo.png',
        path: authorizePath('ultrahuman'),
        external: true
      },
      {
        id: 'fitbit',
        label: 'Fitbit',
        description: ts.value('apps_card_fitbit_desc'),
        logo: '/images/logos/fitbit_square.png',
        path: '/connect-fitbit'
      },
      {
        id: 'yazio',
        label: 'Yazio',
        description: ts.value('apps_card_yazio_desc'),
        logo: '/images/logos/yazio_square.webp',
        path: '/connect-yazio'
      }
    ]
    // A service that takes no new connections is left out, not shown as a dead end.
    const isOpen = (provider: Provider) =>
      !(provider.id === 'strava' && config.public.stravaEnabled === false) &&
      !(provider.id === 'whoop' && isWhoopDisabled.value)

    return [
      { titleKey: 'connect_group_training', providers: training.filter(isOpen) },
      { titleKey: 'connect_group_recovery', providers: recovery.filter(isOpen) }
    ]
  })

  function connect(provider: Provider) {
    trackIntegrationConnectStart(provider.id, { surface: 'setup_hub' })
    if (provider.path) {
      void navigateTo(provider.path, { external: provider.external })
    } else if (config.public.intervalsOauthEnabled !== false) {
      void signIn('intervals', { callbackUrl: window.location.href, link: true })
    } else {
      void navigateTo('/connect-intervals')
    }
  }
</script>
