<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar :title="p('title', 'Connect Yazio')">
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
                  src="/images/logos/yazio_square.webp"
                  :alt="tr('connect_logo_alt', '{provider} Logo', { provider: 'Yazio' })"
                  class="w-8 h-8 object-contain"
                />
              </div>
              <div>
                <h2 class="text-lg font-semibold text-highlighted">
                  {{ p('title', 'Connect Yazio') }}
                </h2>
                <p class="text-sm text-muted">
                  {{ p('subtitle', 'Track your nutrition and fueling for optimized performance.') }}
                </p>
              </div>
            </div>
          </template>

          <div class="space-y-6">
            <div v-if="error" class="p-4 bg-red-50 border border-red-200 rounded-lg">
              <p class="text-sm text-red-600">{{ error }}</p>
            </div>

            <div v-if="success" class="p-4 bg-green-50 border border-green-200 rounded-lg">
              <p class="text-sm text-green-600">
                {{ p('success', 'Successfully connected to Yazio!') }}
              </p>
            </div>

            <div class="bg-blue-50 dark:bg-blue-950/30 p-4 rounded-lg">
              <h3 class="text-base font-semibold text-blue-900 dark:text-blue-200 mb-2">
                {{ p('access_title', `What we'll access:`) }}
              </h3>
              <ul class="text-sm text-blue-700 dark:text-blue-300 space-y-1">
                <li>• {{ p('access_macros', 'Daily calorie and macro tracking') }}</li>
                <li>
                  • {{ p('access_meals', 'Meal breakdowns (breakfast, lunch, dinner, snacks)') }}
                </li>
                <li>• {{ p('access_water', 'Water intake') }}</li>
                <li>• {{ p('access_goals', 'Nutrition goals vs actual') }}</li>
              </ul>
            </div>

            <form class="space-y-4" @submit.prevent="handleConnect">
              <UFormField :label="p('username', 'Yazio Username')" required>
                <UInput
                  id="yazio-username"
                  v-model="username"
                  class="w-full"
                  :placeholder="p('username_placeholder', 'Enter your email or username')"
                  size="lg"
                  autocomplete="username"
                />
              </UFormField>

              <UFormField :label="p('password', 'Yazio Password')" required>
                <UInput
                  id="yazio-password"
                  v-model="password"
                  class="w-full"
                  type="password"
                  :placeholder="p('password_placeholder', 'Enter your password')"
                  size="lg"
                  autocomplete="current-password"
                />
              </UFormField>
            </form>

            <div class="text-xs text-muted text-center">
              <p>{{ p('encrypted', 'Your credentials are encrypted and stored securely.') }}</p>
              <p>{{ p('no_share', 'We never share your data with third parties.') }}</p>
            </div>
          </div>

          <template #footer>
            <div class="flex justify-end gap-3">
              <UButton
                color="neutral"
                variant="outline"
                @click="
                  () => {
                    void goBack()
                  }
                "
                >{{ cancel() }}</UButton
              >
              <UButton
                :loading="loading"
                :disabled="!username || !password"
                color="success"
                @click="
                  () => {
                    void handleConnect()
                  }
                "
              >
                {{ p('button', 'Connect Yazio') }}
              </UButton>
            </div>
          </template>
        </UCard>
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  const router = useRouter()
  const { p, tr, back, cancel } = useConnectI18n('yazio')

  useHead({
    title: () => p('title', 'Connect Yazio'),
    meta: [
      {
        name: 'description',
        content: () =>
          p('meta', 'Connect your Yazio account to track nutrition, calories, and macros.')
      }
    ]
  })

  const username = ref('')
  const password = ref('')
  const loading = ref(false)
  const error = ref('')
  const success = ref(false)

  const goBack = () => {
    router.push('/dashboard')
  }

  const handleConnect = async () => {
    if (!username.value || !password.value) return

    loading.value = true
    error.value = ''
    success.value = false

    try {
      const response = await $fetch<any, string & {}>('/api/integrations/yazio/connect', {
        method: 'POST',
        body: {
          username: username.value,
          password: password.value
        }
      })

      if (response.success) {
        success.value = true
        setTimeout(() => {
          navigateTo('/dashboard')
        }, 2000)
      }
    } catch (e: any) {
      error.value = e.data?.message || p('failed_desc', 'Failed to connect to Yazio')
    } finally {
      loading.value = false
    }
  }
</script>
