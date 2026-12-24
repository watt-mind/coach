<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar :title="p('title', 'Connect Withings')">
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
                class="w-12 h-12 bg-default/10 rounded-lg flex items-center justify-center shrink-0 overflow-hidden ring-1 ring-white/20"
              >
                <img
                  src="/images/logos/withings.png"
                  :alt="tr('connect_logo_alt', '{provider} Logo', { provider: 'Withings' })"
                  class="w-8 h-8 object-contain"
                />
              </div>
              <div>
                <h2 class="text-lg font-semibold text-highlighted">
                  {{ p('title', 'Connect Withings') }}
                </h2>
                <p class="text-sm text-muted">
                  {{
                    p(
                      'subtitle',
                      'Connect your Withings account to sync weight and body composition data.'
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
                <li>• {{ p('get_weight', 'Automatic weight syncing') }}</li>
                <li>• {{ p('get_fat', 'Body fat percentage tracking') }}</li>
                <li>• {{ p('get_muscle', 'Muscle mass and hydration metrics') }}</li>
                <li>• {{ p('get_history', 'Historical data import') }}</li>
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
                      p(
                        'redirect',
                        `You'll be redirected to Withings' secure login page. We never see your password. You can revoke access anytime from your Withings account settings.`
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
                    p('perm_metrics', 'Read user metrics (weight, body composition)')
                  }}</span>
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
                @click="
                  () => {
                    void connect()
                  }
                "
              >
                {{ p('button', 'Connect Withings') }}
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
  const { p, tr, back, cancel, failedTitle, secureOAuthTitle } = useConnectI18n('withings')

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

  const goBack = () => {
    router.push('/settings/apps')
  }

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
