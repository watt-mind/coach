<template>
  <SettingsConnectServiceCard
    :title="p('title', 'Connect Wahoo')"
    provider="Wahoo"
    logo="/images/logos/wahoo_logo_square.jpeg"
    :description="p('subtitle', 'Sync your workouts and training plans with Wahoo Cloud.')"
    back-to="/dashboard"
    :submit-text="p('button', 'Connect with Wahoo')"
    :loading="connecting"
    :features="[
      p('sync_completed', 'Completed workouts from your Wahoo devices'),
      p('sync_data', 'High-resolution power and heart rate data'),
      p('sync_planned', 'Planned workouts automatically pushed to your head unit'),
      p('sync_zones', 'Training zones and profile metrics')
    ]"
    :info="
      tr(
        'connect_redirect_secure',
        'You sign in at {provider} itself. We never see your password. You can revoke access there at any time.',
        { provider: 'Wahoo' }
      )
    "
    @connect="connect"
  />
</template>

<script setup lang="ts">
  const toast = useToast()
  const { p, tr, failedTitle } = useConnectI18n('wahoo')

  definePageMeta({
    middleware: 'auth'
  })

  useHead({
    title: () => p('title', 'Connect Wahoo'),
    meta: [
      {
        name: 'description',
        content: () =>
          p('meta', 'Connect your Wahoo account to sync activities and planned workouts.')
      }
    ]
  })

  const connecting = ref(false)

  const connect = async () => {
    connecting.value = true
    try {
      window.location.href = '/api/integrations/wahoo/authorize'
    } catch (error: any) {
      toast.add({
        title: failedTitle(),
        description: error.message || p('failed_desc', 'Failed to connect to Wahoo'),
        color: 'error'
      })
      connecting.value = false
    }
  }
</script>
