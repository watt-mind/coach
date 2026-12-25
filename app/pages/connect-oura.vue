<template>
  <SettingsConnectServiceCard
    :title="p('title', 'Connect Oura')"
    provider="Oura"
    logo="/images/logos/oura_wordmark_black.svg"
    :description="
      p('subtitle', 'Connect your Oura account to sync readiness, sleep, and activity data.')
    "
    back-to="/settings/apps"
    :submit-text="p('button', 'Connect Oura')"
    :loading="connecting"
    wide-logo
    :features="[
      p('get_readiness', 'Daily readiness scores and contributors'),
      p('get_hrv', 'Heart rate variability (HRV) and Resting Heart Rate'),
      p('get_sleep', 'Sleep stages, quality, and duration'),
      p('get_activity', 'Activity levels and burned calories'),
      p('get_temp', 'Body temperature deviations and respiratory rate')
    ]"
    :permissions="[
      p('perm_summaries', 'Read daily summaries (Sleep, Activity, Readiness)'),
      p('perm_hr', 'Read heart rate and HRV data'),
      p('perm_workouts', 'Read workout and session information'),
      p('perm_profile', 'Read personal information (Email, Profile)')
    ]"
    :info="
      tr(
        'connect_redirect_secure',
        'You sign in at {provider} itself. We never see your password. You can revoke access there at any time.',
        { provider: 'Oura' }
      )
    "
    @connect="connect"
  />
</template>

<script setup lang="ts">
  const toast = useToast()
  const { p, tr, failedTitle } = useConnectI18n('oura')

  definePageMeta({
    middleware: 'auth'
  })

  useHead({
    title: () => p('title', 'Connect Oura'),
    meta: [
      {
        name: 'description',
        content: () =>
          p('meta', 'Connect your Oura account to sync readiness, sleep, and activity data.')
      }
    ]
  })

  const connecting = ref(false)

  const connect = async () => {
    connecting.value = true
    try {
      // Redirect to the authorize endpoint which will redirect to Oura OAuth
      window.location.href = '/api/integrations/oura/authorize'
    } catch (error: any) {
      toast.add({
        title: failedTitle(),
        description: error.message || p('failed_desc', 'Failed to initiate Oura connection'),
        color: 'error'
      })
      connecting.value = false
    }
  }
</script>
