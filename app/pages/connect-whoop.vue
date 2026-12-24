<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar :title="p('title', 'Connect WHOOP')">
        <template #leading>
          <UButton
            icon="i-heroicons-arrow-left"
            variant="ghost"
            color="neutral"
            @click="
              () => {
                void goBack()
              }
            "
          >
            {{ back() }}
          </UButton>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="p-6 max-w-2xl mx-auto">
        <UCard>
          <template #header>
            <div class="flex items-center gap-4">
              <div
                class="w-12 h-12 bg-default/10 rounded-lg flex items-center justify-center overflow-hidden ring-1 ring-white/20"
              >
                <img
                  src="/images/logos/whoop_square.svg"
                  :alt="tr('connect_logo_alt', '{provider} Logo', { provider: 'WHOOP' })"
                  class="w-8 h-8 object-contain"
                />
              </div>
              <div>
                <h2 class="text-lg font-semibold text-highlighted">
                  {{ p('title', 'Connect WHOOP') }}
                </h2>
                <p class="text-sm text-muted">
                  {{ p('subtitle', 'Connect your WHOOP account to sync recovery and sleep data.') }}
                </p>
              </div>
            </div>
          </template>

          <div class="space-y-6">
            <UAlert
              v-if="isWhoopDisabled"
              color="warning"
              variant="soft"
              icon="i-heroicons-exclamation-triangle"
              :title="p('disabled_title', 'WHOOP integration is temporarily unavailable')"
              :description="
                p('disabled_desc', 'WHOOP connections are currently disabled on coachwatts.com.')
              "
            />

            <div class="bg-muted/50 p-4 rounded-lg">
              <h3 class="text-base font-semibold text-highlighted mb-2">
                {{ tr('connect_what_youll_get', `What you'll get:`) }}
              </h3>
              <ul class="text-sm text-muted space-y-2">
                <li>• {{ p('get_recovery', 'Daily recovery scores and readiness metrics') }}</li>
                <li>• {{ p('get_hrv', 'Heart rate variability (HRV) data') }}</li>
                <li>• {{ p('get_sleep', 'Sleep quality and duration tracking') }}</li>
                <li>• {{ p('get_rhr', 'Resting heart rate trends') }}</li>
                <li>• {{ p('get_spo2', 'SpO2 measurements') }}</li>
              </ul>
            </div>

            <div class="bg-blue-50 dark:bg-blue-950 p-4 rounded-lg">
              <div class="flex gap-3">
                <UIcon
                  name="i-heroicons-information-circle"
                  class="w-5 h-5 text-blue-600 flex-shrink-0 mt-0.5"
                />
                <div class="text-sm">
                  <p class="font-medium text-blue-900 dark:text-blue-100 mb-1">
                    {{ secureOAuthTitle() }}
                  </p>
                  <p class="text-blue-700 dark:text-blue-300">
                    {{
                      tr(
                        'connect_redirect_secure',
                        `You'll be redirected to {provider}'s secure login page. We never see your password. You can revoke access anytime from your {provider} account settings.`,
                        { provider: 'WHOOP' }
                      )
                    }}
                  </p>
                </div>
              </div>
            </div>

            <div class="space-y-3">
              <h3 class="text-base font-semibold text-highlighted">
                {{ tr('connect_permissions_title', `Permissions we'll request:`) }}
              </h3>
              <div class="space-y-2 text-sm text-muted">
                <div class="flex items-center gap-2">
                  <UIcon name="i-heroicons-check-circle" class="w-4 h-4 text-green-600" />
                  <span>{{ p('perm_recovery', 'Read recovery data') }}</span>
                </div>
                <div class="flex items-center gap-2">
                  <UIcon name="i-heroicons-check-circle" class="w-4 h-4 text-green-600" />
                  <span>{{ p('perm_sleep', 'Read sleep data') }}</span>
                </div>
                <div class="flex items-center gap-2">
                  <UIcon name="i-heroicons-check-circle" class="w-4 h-4 text-green-600" />
                  <span>{{ p('perm_workout', 'Read workout data') }}</span>
                </div>
                <div class="flex items-center gap-2">
                  <UIcon name="i-heroicons-check-circle" class="w-4 h-4 text-green-600" />
                  <span>{{ p('perm_profile', 'Read profile information') }}</span>
                </div>
                <div class="flex items-center gap-2">
                  <UIcon name="i-heroicons-check-circle" class="w-4 h-4 text-green-600" />
                  <span>{{ p('perm_body', 'Read body measurements') }}</span>
                </div>
              </div>
            </div>
          </div>

          <template #footer>
            <div class="flex justify-end gap-3">
              <UButton to="/dashboard" color="neutral" variant="outline">{{ cancel() }}</UButton>
              <UButton
                :loading="connecting"
                color="primary"
                :disabled="isWhoopDisabled"
                @click="
                  () => {
                    void connect()
                  }
                "
              >
                {{
                  isWhoopDisabled
                    ? p('unavailable_button', 'Temporarily unavailable')
                    : p('button', 'Connect WHOOP')
                }}
              </UButton>
            </div>
          </template>
        </UCard>
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  const toast = useToast()
  const router = useRouter()
  const { p, tr, back, cancel, failedTitle, secureOAuthTitle } = useConnectI18n('whoop')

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

  const goBack = () => {
    router.push('/dashboard')
  }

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
