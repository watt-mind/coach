<template>
  <SettingsConnectServiceCard
    :title="p('title', 'Connect Yazio')"
    provider="Yazio"
    logo="/images/logos/yazio_square.webp"
    :description="p('subtitle', 'Track your nutrition and fueling for optimized performance.')"
    back-to="/dashboard"
    :submit-text="p('button', 'Connect Yazio')"
    :loading="loading"
    :features="[
      p('access_macros', 'Daily calorie and macro tracking'),
      p('access_meals', 'Meal breakdowns (breakfast, lunch, dinner, snacks)'),
      p('access_water', 'Water intake'),
      p('access_goals', 'Nutrition goals vs actual')
    ]"
    :info="`${p('encrypted', 'Your credentials are encrypted and stored securely.')} ${p('no_share', 'We never share your data with third parties.')}`"
    :disabled="!username || !password"
    @connect="handleConnect"
  >
    <template v-if="error || success" #notice>
      <UAlert
        :color="error ? 'error' : 'success'"
        variant="soft"
        :title="error || p('success', 'Successfully connected to Yazio!')"
      />
    </template>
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
  </SettingsConnectServiceCard>
</template>

<script setup lang="ts">
  definePageMeta({
    middleware: 'auth'
  })

  const { serverError } = useServerMessage()
  const { p, tr } = useConnectI18n('yazio')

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
      error.value = serverError(e) || p('failed_desc', 'Failed to connect to Yazio')
    } finally {
      loading.value = false
    }
  }
</script>
