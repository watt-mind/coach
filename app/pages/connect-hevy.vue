<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar :title="p('title', 'Connect Hevy')">
        <template #leading>
          <UButton
            icon="i-ph-arrow-left-bold"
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
      <div class="w-full max-w-2xl mx-auto">
        <UCard>
          <template #header>
            <div class="flex items-center gap-4">
              <div
                class="w-12 h-12 bg-white/10 rounded-lg flex items-center justify-center shrink-0 overflow-hidden ring-1 ring-white/20"
              >
                <img
                  src="/images/logos/hevy-icon.png"
                  :alt="tr('connect_logo_alt', '{provider} Logo', { provider: 'Hevy' })"
                  class="w-8 h-8 object-contain"
                />
              </div>
              <div>
                <h2 class="text-lg font-semibold text-highlighted">
                  {{ p('title', 'Connect Hevy') }}
                </h2>
                <p class="text-sm text-muted">
                  {{ p('subtitle', 'Enter your Hevy API key to connect your account.') }}
                </p>
              </div>
            </div>
          </template>

          <div class="space-y-6">
            <div>
              <h3 class="text-base font-semibold text-highlighted mb-2">
                {{ tr('connect_instructions', 'Instructions') }}
              </h3>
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
            </div>

            <div class="space-y-4">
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
            </div>
          </div>

          <template #footer>
            <div class="flex justify-end gap-3">
              <UButton to="/settings/apps" color="neutral" variant="outline">{{
                cancel()
              }}</UButton>
              <UButton
                :loading="connecting"
                :disabled="!apiKey"
                @click="
                  () => {
                    void connect()
                  }
                "
              >
                {{ p('button', 'Connect') }}
              </UButton>
            </div>
          </template>
        </UCard>
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  const { serverError } = useServerMessage()
  const toast = useToast()
  const router = useRouter()
  const { p, tr, back, cancel, failedTitle } = useConnectI18n('hevy')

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

  const goBack = () => {
    router.push('/settings/apps')
  }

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

      // Navigate back to settings
      await router.push('/settings/apps')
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
