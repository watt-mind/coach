<template>
  <SettingsConnectServiceCard
    :title="p('title', 'Connect WHOOP')"
    provider="WHOOP"
    logo="/images/logos/whoop_square.svg"
    :description="p('subtitle', 'Connect your WHOOP account to sync recovery and sleep data.')"
    back-to="/dashboard"
    :submit-text="
      isWhoopDisabled
        ? p('unavailable_button', 'Temporarily unavailable')
        : p('button', 'Connect WHOOP')
    "
    :loading="connecting"
    :features="[
      p('get_recovery', 'Daily recovery scores and readiness metrics'),
      p('get_hrv', 'Heart rate variability (HRV) data'),
      p('get_sleep', 'Sleep quality and duration tracking'),
      p('get_rhr', 'Resting heart rate trends'),
      p('get_spo2', 'SpO2 measurements')
    ]"
    :permissions="[
      p('perm_recovery', 'Read recovery data'),
      p('perm_sleep', 'Read sleep data'),
      p('perm_workout', 'Read workout data'),
      p('perm_profile', 'Read profile information'),
      p('perm_body', 'Read body measurements')
    ]"
    :info="
      tr(
        'connect_redirect_secure',
        'You sign in at {provider} itself. We never see your password. You can revoke access there at any time.',
        { provider: 'WHOOP' }
      )
    "
    :disabled="isWhoopDisabled"
    @connect="connect"
  >
    <template v-if="isWhoopDisabled" #notice>
      <UAlert
        color="warning"
        variant="soft"
        icon="i-ph-warning-bold"
        :title="p('disabled_title', 'WHOOP integration is temporarily unavailable')"
        :description="
          p('disabled_desc', 'WHOOP connections are currently disabled on coachwatts.com.')
        "
      />
    </template>
  </SettingsConnectServiceCard>
</template>

<script setup lang="ts">
  const toast = useToast()
  const { p, tr, failedTitle } = useConnectI18n('whoop')

  definePageMeta({
    middleware: 'auth'
  })

  useHead({
    title: () => p('title', 'Connect WHOOP'),
    meta: [
      {
        name: 'description',
        content: () =>
          p('meta', 'Connect your WHOOP account to sync recovery, sleep, and strain data.')
      }
    ]
  })

  const connecting = ref(false)
  const isWhoopDisabled = computed(() => {
    const hostname = import.meta.client ? window.location.hostname : useRequestURL().hostname
    return hostname === 'coachwatts.com' || hostname === 'www.coachwatts.com'
  })

  const connect = async () => {
    if (isWhoopDisabled.value) return
    connecting.value = true
    try {
      // Redirect to the authorize endpoint which will redirect to WHOOP OAuth
      window.location.href = '/api/integrations/whoop/authorize'
    } catch (error: any) {
      toast.add({
        title: failedTitle(),
        description: error.message || p('failed_desc', 'Failed to initiate WHOOP connection'),
        color: 'error'
      })
      connecting.value = false
    }
  }
</script>
