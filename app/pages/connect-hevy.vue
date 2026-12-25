<template>
  <SettingsConnectServiceCard
    :title="p('title', 'Connect Hevy')"
    provider="Hevy"
    logo="/images/logos/hevy-icon.png"
    :description="p('subtitle', 'Enter your Hevy API key to connect your account.')"
    back-to="/settings/apps"
    :submit-text="p('button', 'Connect')"
    :loading="connecting"
    :disabled="!apiKey"
    @connect="connect"
  >
    <section>
      <h2 class="mb-2 text-base font-semibold text-highlighted">
        {{ tr('connect_instructions', 'Instructions') }}
      </h2>
      <ol class="text-sm text-muted space-y-2">
        <li>
          {{ goToStep[0]
          }}<a
            href="https://hevy.com/settings?developer"
            target="_blank"
            class="text-primary underline"
            >hevy.com/settings</a
          >{{ goToStep[1] }}
        </li>
        <li>{{ p('step_copy', '2. Generate or copy your API Key') }}</li>
        <li>{{ p('step_paste', '3. Paste it below') }}</li>
      </ol>
    </section>

    <UFormField :label="tr('connect_api_key_label', 'API Key')" required>
      <UInput
        id="hevy-api-key"
        v-model="apiKey"
        class="w-full"
        type="password"
        :placeholder="p('placeholder', 'Enter your Hevy API key')"
        size="lg"
        autocomplete="current-password"
      />
    </UFormField>
  </SettingsConnectServiceCard>
</template>

<script setup lang="ts">
  const { serverError } = useServerMessage()
  const { pageAfterConnecting } = useOnboardingStatus()
  const toast = useToast()
  const router = useRouter()
  const { p, tr, failedTitle } = useConnectI18n('hevy')

  const goToStep = computed(() =>
    p('step_go', '1. Go to {link} (Developer section)', { link: '\u0000' }).split('\u0000')
  )

  definePageMeta({
    middleware: 'auth'
  })

  useHead({
    title: () => p('title', 'Connect Hevy'),
    meta: [
      {
        name: 'description',
        content: () => p('meta', 'Connect your Hevy account to import strength training workouts.')
      }
    ]
  })

  const apiKey = ref('')
  const connecting = ref(false)

  const connect = async () => {
    if (!apiKey.value) {
      toast.add({
        title: p('missing_title', 'Missing Information'),
        description: p('missing_desc', 'Please enter your API key'),
        color: 'error'
      })
      return
    }

    connecting.value = true
    try {
      await $fetch<any, string & {}>('/api/integrations/hevy', {
        method: 'POST',
        body: {
          apiKey: apiKey.value
        }
      })

      // Trigger initial sync immediately
      await $fetch<any, string & {}>('/api/integrations/sync', {
        method: 'POST',
        body: {
          provider: 'hevy'
        }
      })

      toast.add({
        title: p('success_title', 'Connected!'),
        description: p('success_desc', 'Successfully connected to Hevy'),
        color: 'success'
      })

      await router.push(await pageAfterConnecting())
    } catch (error: any) {
      toast.add({
        title: failedTitle(),
        description: serverError(error) || p('failed_desc', 'Failed to connect to Hevy'),
        color: 'error'
      })
    } finally {
      connecting.value = false
    }
  }
</script>
