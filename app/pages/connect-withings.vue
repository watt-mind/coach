<template>
  <SettingsConnectServiceCard
    :title="p('title', 'Connect Withings')"
    provider="Withings"
    logo="/images/logos/withings.svg"
    :description="
      p('subtitle', 'Connect your Withings account to sync weight and body composition data.')
    "
    back-to="/settings/apps"
    :submit-text="p('button', 'Connect Withings')"
    :loading="connecting"
    wide-logo
    :features="[
      p('get_weight', 'Automatic weight syncing'),
      p('get_fat', 'Body fat percentage tracking'),
      p('get_muscle', 'Muscle mass and hydration metrics'),
      p('get_history', 'Historical data import')
    ]"
    :permissions="[p('perm_metrics', 'Read user metrics (weight, body composition)')]"
    :info="
      tr(
        'connect_redirect_secure',
        'You sign in at {provider} itself. We never see your password. You can revoke access there at any time.',
        { provider: 'Withings' }
      )
    "
    @connect="connect"
  />
</template>

<script setup lang="ts">
  const toast = useToast()
  const { p, tr, failedTitle } = useConnectI18n('withings')

  definePageMeta({
    middleware: 'auth'
  })

  useHead({
    title: () => p('title', 'Connect Withings'),
    meta: [
      {
        name: 'description',
        content: () =>
          p('meta', 'Connect your Withings account to sync weight and body composition data.')
      }
    ]
  })

  const connecting = ref(false)

  const connect = async () => {
    connecting.value = true
    try {
      // Redirect to the authorize endpoint which will redirect to Withings OAuth
      window.location.href = '/api/integrations/withings/authorize'
    } catch (error: any) {
      toast.add({
        title: failedTitle(),
        description: error.message || p('failed_desc', 'Failed to initiate Withings connection'),
        color: 'error'
      })
      connecting.value = false
    }
  }
</script>
