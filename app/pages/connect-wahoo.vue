<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar :title="p('title', 'Connect Wahoo')">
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
                  src="/images/logos/wahoo_logo_square.jpeg"
                  :alt="tr('connect_logo_alt', '{provider} Logo', { provider: 'Wahoo' })"
                  class="w-full h-full object-cover"
                />
              </div>
              <div>
                <h2 class="text-lg font-semibold text-highlighted">
                  {{ p('title', 'Connect Wahoo') }}
                </h2>
                <p class="text-sm text-muted">
                  {{ p('subtitle', 'Sync your workouts and training plans with Wahoo Cloud.') }}
                </p>
              </div>
            </div>
          </template>

          <div class="space-y-6">
            <div class="bg-muted/50 p-4 rounded-lg">
              <h3 class="text-base font-semibold text-highlighted mb-2">
                {{ p('sync_title', 'What will be synced?') }}
              </h3>
              <ul class="text-sm text-muted space-y-2">
                <li>✓ {{ p('sync_completed', 'Completed workouts from your Wahoo devices') }}</li>
                <li>✓ {{ p('sync_data', 'High-resolution power and heart rate data') }}</li>
                <li>
                  ✓
                  {{ p('sync_planned', 'Planned workouts automatically pushed to your head unit') }}
                </li>
                <li>✓ {{ p('sync_zones', 'Training zones and profile metrics') }}</li>
              </ul>
            </div>

            <div class="bg-blue-50 dark:bg-blue-950/30 p-4 rounded-lg">
              <div class="flex items-start gap-3">
                <UIcon
                  name="i-heroicons-information-circle"
                  class="w-5 h-5 text-blue-600 flex-shrink-0 mt-0.5"
                />
                <div class="text-sm text-blue-900 dark:text-blue-200">
                  <p class="font-medium mb-1">{{ oauthTitle() }}</p>
                  <p>
                    {{
                      p(
                        'redirect',
                        `You'll be redirected to Wahoo Cloud to authorize access. This enables bidirectional sync between Coach Watts and your Wahoo ELEMNT.`
                      )
                    }}
                  </p>
                </div>
              </div>
            </div>
          </div>

          <template #footer>
            <div class="flex justify-end gap-3">
              <UButton to="/dashboard" color="neutral" variant="outline">{{ cancel() }}</UButton>
              <UButton
                :loading="connecting"
                icon="i-heroicons-bolt"
                @click="
                  () => {
                    void connect()
                  }
                "
              >
                {{ p('button', 'Connect with Wahoo') }}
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
  const { p, tr, back, cancel, failedTitle, oauthTitle } = useConnectI18n('wahoo')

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

  const goBack = () => {
    router.push('/dashboard')
  }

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
