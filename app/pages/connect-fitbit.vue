<template>
  <SettingsConnectServiceCard
    :title="p('title', 'Connect Fitbit')"
    provider="Fitbit"
    logo="/images/logos/fitbit_square.png"
    :description="
      p('subtitle', 'Connect your Fitbit account to sync nutrition, sleep, and heart-rate trends.')
    "
    back-to="/settings/apps"
    :submit-text="p('button', 'Connect Fitbit')"
    :loading="connecting"
    :features="[
      p('get_calories', 'Daily calories and macros'),
      p('get_foods', 'Logged foods and meal entries'),
      p('get_water', 'Water intake summaries'),
      p('get_sleep', 'Sleep duration and stage summaries'),
      p('get_hrv', 'HRV and resting heart-rate trends')
    ]"
    :permissions="[
      p('perm_nutrition', 'Read nutrition and food logs'),
      p('perm_sleep', 'Read sleep and recovery metrics'),
      p('perm_hr', 'Read heart-rate and HRV summaries')
    ]"
    :info="
      tr(
        'connect_redirect_secure',
        'You sign in at {provider} itself. We never see your password. You can revoke access there at any time.',
        { provider: 'Fitbit' }
      )
    "
    @connect="connect"
  />
</template>

<script setup lang="ts">
  const toast = useToast()
  const { p, tr, failedTitle } = useConnectI18n('fitbit')

  definePageMeta({
    middleware: 'auth'
  })

  useHead({
    title: () => p('title', 'Connect Fitbit'),
    meta: [
      {
        name: 'description',
        content: () =>
          p('meta', 'Connect your Fitbit account to sync nutrition, sleep, and heart-rate trends.')
      }
    ]
  })

  const connecting = ref(false)

  const connect = async () => {
    connecting.value = true
    try {
      window.location.href = '/api/integrations/fitbit/authorize'
    } catch (error: any) {
      toast.add({
        title: failedTitle(),
        description: error.message || p('failed_desc', 'Failed to initiate Fitbit connection'),
        color: 'error'
      })
      connecting.value = false
    }
  }
</script>
