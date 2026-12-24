<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar :title="p('title', 'Connect Oura')">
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
                  src="/images/logos/oura.svg"
                  :alt="tr('connect_logo_alt', '{provider} Logo', { provider: 'Oura' })"
                  class="w-8 h-8 object-contain"
                />
              </div>
              <div>
                <h2 class="text-lg font-semibold text-highlighted">
                  {{ p('title', 'Connect Oura') }}
                </h2>
                <p class="text-sm text-muted">
                  {{
                    p(
                      'subtitle',
                      'Connect your Oura account to sync readiness, sleep, and activity data.'
                    )
                  }}
                </p>
              </div>
            </div>
          </template>

          <div class="space-y-6">
            <div class="bg-muted/50 p-4 rounded-lg">
              <h3 class="text-base font-semibold text-highlighted mb-2">
                {{ tr('connect_what_youll_get', `What you'll get:`) }}
              </h3>
              <ul class="text-sm text-muted space-y-2">
                <li>• {{ p('get_readiness', 'Daily readiness scores and contributors') }}</li>
                <li>• {{ p('get_hrv', 'Heart rate variability (HRV) and Resting Heart Rate') }}</li>
                <li>• {{ p('get_sleep', 'Sleep stages, quality, and duration') }}</li>
                <li>• {{ p('get_activity', 'Activity levels and burned calories') }}</li>
                <li>• {{ p('get_temp', 'Body temperature deviations and respiratory rate') }}</li>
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
                        { provider: 'Oura' }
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
                  <span>{{
                    p('perm_summaries', 'Read daily summaries (Sleep, Activity, Readiness)')
                  }}</span>
                </div>
                <div class="flex items-center gap-2">
                  <UIcon name="i-heroicons-check-circle" class="w-4 h-4 text-green-600" />
                  <span>{{ p('perm_hr', 'Read heart rate and HRV data') }}</span>
                </div>
                <div class="flex items-center gap-2">
                  <UIcon name="i-heroicons-check-circle" class="w-4 h-4 text-green-600" />
                  <span>{{ p('perm_workouts', 'Read workout and session information') }}</span>
                </div>
                <div class="flex items-center gap-2">
                  <UIcon name="i-heroicons-check-circle" class="w-4 h-4 text-green-600" />
                  <span>{{ p('perm_profile', 'Read personal information (Email, Profile)') }}</span>
                </div>
              </div>
            </div>
          </div>

          <template #footer>
            <div class="flex flex-col gap-4">
              <div
                class="flex justify-center opacity-50 grayscale hover:grayscale-0 transition-all"
              >
                <img
                  src="/images/logos/oura_wordmark_black.svg"
                  :alt="p('wordmark_alt', 'Oura Wordmark')"
                  class="h-6 dark:hidden"
                />
                <img
                  src="/images/logos/oura_wordmark_white.svg"
                  :alt="p('wordmark_alt', 'Oura Wordmark')"
                  class="h-6 hidden dark:block"
                />
              </div>
              <div class="flex justify-end gap-3">
                <UButton to="/dashboard" color="neutral" variant="outline">{{ cancel() }}</UButton>
                <UButton
                  :loading="connecting"
                  color="primary"
                  @click="
                    () => {
                      void connect()
                    }
                  "
                >
                  {{ p('button', 'Connect Oura') }}
                </UButton>
              </div>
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
  const { p, tr, back, cancel, failedTitle, secureOAuthTitle } = useConnectI18n('oura')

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

  const goBack = () => {
    router.push('/settings/apps')
  }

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
