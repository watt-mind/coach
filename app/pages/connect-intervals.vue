<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar :title="p('title', 'Connect Intervals.icu')">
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
                class="w-12 h-12 bg-white/10 rounded-lg flex items-center justify-center overflow-hidden ring-1 ring-white/20"
              >
                <img
                  src="/images/logos/intervals.png"
                  :alt="tr('connect_logo_alt', '{provider} Logo', { provider: 'Intervals.icu' })"
                  class="w-8 h-8 object-contain"
                />
              </div>
              <div>
                <h2 class="text-lg font-semibold text-highlighted">
                  {{ p('title', 'Connect Intervals.icu') }}
                </h2>
                <p class="text-sm text-muted">
                  {{
                    p('subtitle', 'Enter your Intervals.icu credentials to connect your account.')
                  }}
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
                    href="https://intervals.icu/settings"
                    target="_blank"
                    class="text-primary hover:underline"
                    >intervals.icu/settings</a
                  >{{ goToStep[1] }}
                </li>
                <li>
                  {{
                    p('step_athlete', '2. Note your Athlete ID shown at the top (e.g., "i12345")')
                  }}
                </li>
                <li>
                  {{ p('step_copy', '3. Scroll to the "API Key" section and copy your API key') }}
                </li>
                <li>{{ p('step_paste', '4. Paste both values below') }}</li>
              </ol>
            </div>

            <div class="space-y-4">
              <UFormField :label="p('athlete_id', 'Athlete ID')" required>
                <UInput
                  id="intervals-athlete-id"
                  v-model="athleteId"
                  class="w-full"
                  :placeholder="p('athlete_placeholder', 'e.g., i12345')"
                  size="lg"
                  autocomplete="username"
                />
                <template #help>{{
                  p('athlete_help', 'Shown at the top of intervals.icu/settings page')
                }}</template>
              </UFormField>

              <UFormField :label="tr('connect_api_key_label', 'API Key')" required>
                <UInput
                  id="intervals-api-key"
                  v-model="apiKey"
                  class="w-full"
                  type="password"
                  :placeholder="p('key_placeholder', 'Enter your API key')"
                  size="lg"
                  autocomplete="current-password"
                />
                <template #help>
                  {{
                    p('key_help', 'Find this in the "API Key" section at intervals.icu/settings')
                  }}
                </template>
              </UFormField>
            </div>
          </div>

          <template #footer>
            <div class="flex justify-end gap-3">
              <UButton to="/dashboard" color="neutral" variant="outline">{{ cancel() }}</UButton>
              <UButton
                :loading="connecting"
                :disabled="!apiKey || !athleteId"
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
  const { p, tr, back, cancel, failedTitle } = useConnectI18n('intervals')

  const goToStep = computed(() =>
    p('step_go', '1. Go to {link}', { link: '\u0000' }).split('\u0000')
  )

  definePageMeta({
    middleware: 'auth'
  })

  useHead({
    title: () => p('title', 'Connect Intervals.icu'),
    meta: [
      {
        name: 'description',
        content: () =>
          p('meta', 'Connect your Intervals.icu account to import activities and training data.')
      }
    ]
  })

  const athleteId = ref('')
  const apiKey = ref('')
  const connecting = ref(false)

  const goBack = () => {
    router.push('/dashboard')
  }

  const connect = async () => {
    if (!athleteId.value || !apiKey.value) {
      toast.add({
        title: p('missing_title', 'Missing Information'),
        description: p('missing_desc', 'Please enter both your Athlete ID and API key'),
        color: 'error'
      })
      return
    }

    connecting.value = true
    try {
      const result = await $fetch<any, string & {}>('/api/integrations/intervals', {
        method: 'POST',
        body: {
          apiKey: apiKey.value,
          athleteId: athleteId.value || undefined
        }
      })

      // Trigger initial sync immediately
      await $fetch<any, string & {}>('/api/integrations/sync', {
        method: 'POST',
        body: {
          provider: 'intervals'
        }
      })

      toast.add({
        title: p('success_title', 'Connected!'),
        description: p('success_desc', 'Successfully connected to Intervals.icu as {name}', {
          name: result.athlete.name
        }),
        color: 'success'
      })

      // Navigate back to dashboard
      await router.push('/dashboard')
    } catch (error: any) {
      toast.add({
        title: failedTitle(),
        description:
          error.statusCode === 409
            ? p(
                'account_linked',
                'This Intervals.icu account is connected to another Coach Watts account. Disconnect it there or contact support.'
              )
            : serverError(error) || p('failed_desc', 'Failed to connect to Intervals.icu'),
        color: 'error'
      })
    } finally {
      connecting.value = false
    }
  }
</script>
