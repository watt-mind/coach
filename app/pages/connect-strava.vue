<template>
  <SettingsConnectServiceCard
    :title="p('title', 'Connect Strava')"
    provider="Strava"
    logo="/images/logos/strava.svg"
    :description="p('subtitle', 'Import your activities and training data from Strava.')"
    back-to="/dashboard"
    :submit-text="p('button', 'Connect with Strava')"
    :loading="connecting"
    :features="[
      p('import_activities', 'Your activities (rides, runs, swims, etc.)'),
      p('import_metrics', 'Activity metrics (distance, duration, elevation)'),
      p('import_hr_power', 'Heart rate and power data'),
      p('import_load', 'Performance metrics and training load')
    ]"
    :permissions="[p('perm_read', 'We only ask for read access.')]"
    :info="
      tr(
        'connect_redirect_secure',
        'You sign in at {provider} itself. We never see your password. You can revoke access there at any time.',
        { provider: 'Strava' }
      )
    "
    :disabled="isStravaDisabled"
    @connect="connect"
  >
    <template v-if="isStravaDisabled" #notice>
      <UAlert
        color="warning"
        variant="soft"
        icon="i-ph-warning-bold"
        :title="p('disabled_title', 'Temporarily Unavailable')"
        :description="
          p(
            'disabled_desc',
            'Strava integration is temporarily unavailable. We are working to restore it as soon as possible.'
          )
        "
      />
    </template>
  </SettingsConnectServiceCard>
</template>

<script setup lang="ts">
  const toast = useToast()
  const { p, tr, failedTitle } = useConnectI18n('strava')

  const isStravaDisabled = computed(() => {
    const config = useRuntimeConfig()
    return config.public.stravaEnabled === false
  })

  definePageMeta({
    middleware: 'auth'
  })

  useHead({
    title: () => p('title', 'Connect Strava'),
    meta: [
      {
        name: 'description',
        content: () =>
          p('meta', 'Connect your Strava account to import activities and sync training data.')
      }
    ]
  })

  const connecting = ref(false)

  const connect = async () => {
    connecting.value = true
    try {
      window.location.href = '/api/integrations/strava/authorize'
    } catch (error: any) {
      toast.add({
        title: failedTitle(),
        description: error.message || p('failed_desc', 'Failed to connect to Strava'),
        color: 'error'
      })
      connecting.value = false
    }
  }
</script>
