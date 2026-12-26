<template>
  <SettingsConnectServiceCard
    :title="p('title', 'Connect Liftosaur')"
    provider="Liftosaur"
    logo="/images/logos/liftosaur.svg"
    :description="
      p('subtitle', 'Import completed strength workouts and optional body measurements.')
    "
    back-to="/settings/apps"
    :submit-text="p('button', 'Connect')"
    :loading="connecting"
    @connect="connect"
  >
    <template #notice>
      <UAlert
        color="info"
        variant="soft"
        icon="i-ph-info-bold"
        :title="p('premium_title', 'Liftosaur Premium required')"
        :description="
          p(
            'premium_desc',
            'The Liftosaur REST API is available to accounts with an active Premium subscription.'
          )
        "
      />
    </template>
    <section>
      <h2 class="mb-2 text-base font-semibold text-highlighted">
        {{ p('create_title', 'Create an API key') }}
      </h2>
      <ol class="text-sm text-muted space-y-2">
        <li>{{ p('step_open', '1. Open Liftosaur and go to Settings.') }}</li>
        <li>
          {{ p('step_create', '2. Open API Keys and create a key for Coach Watts.') }}
        </li>
        <li>{{ copyStep[0] }}<code>lftsk_</code>{{ copyStep[1] }}</li>
      </ol>
      <UButton
        class="mt-3"
        color="neutral"
        variant="link"
        size="sm"
        to="https://www.liftosaur.com/doc/api"
        target="_blank"
        trailing-icon="i-ph-arrow-square-out-bold"
      >
        {{ p('docs', 'Liftosaur API documentation') }}
      </UButton>
    </section>

    <UForm ref="form" :schema="schema" :state="state" @submit="submit">
      <UFormField name="apiKey" :label="tr('connect_api_key_label', 'API Key')" required>
        <UInput
          v-model="state.apiKey"
          type="password"
          placeholder="lftsk_..."
          size="lg"
          autocomplete="off"
          class="w-full"
        />
      </UFormField>
    </UForm>
  </SettingsConnectServiceCard>
</template>

<script setup lang="ts">
  import { z } from 'zod'

  const { serverError } = useServerMessage()
  const { pageAfterConnecting } = useOnboardingStatus()

  const toast = useToast()
  const { p, tr, failedTitle } = useConnectI18n('liftosaur')

  definePageMeta({ middleware: 'auth' })

  const copyStep = computed(() =>
    p('step_copy', '3. Copy the key beginning with {prefix} and paste it below.', {
      prefix: '\u0000'
    }).split('\u0000')
  )

  useHead({
    title: () => p('title', 'Connect Liftosaur'),
    meta: [
      {
        name: 'description',
        content: () =>
          p('meta', 'Connect Liftosaur to import strength workouts and body measurements.')
      }
    ]
  })

  const schema = computed(() =>
    z.object({
      apiKey: z
        .string()
        .trim()
        .startsWith('lftsk_', p('key_invalid', 'Enter a Liftosaur API key beginning with lftsk_'))
    })
  )
  const state = reactive({ apiKey: '' })
  const connecting = ref(false)
  const form = useTemplateRef('form')

  function connect() {
    void form.value?.submit()
  }

  async function submit() {
    connecting.value = true
    try {
      await $fetch<any, string & {}>('/api/integrations/liftosaur', {
        method: 'POST',
        body: { apiKey: state.apiKey }
      })

      await $fetch<any, string & {}>('/api/integrations/sync', {
        method: 'POST',
        body: { provider: 'liftosaur' }
      })

      toast.add({
        title: p('success_title', 'Connected!'),
        description: p('success_desc', 'Liftosaur is connected and the initial sync has started.'),
        color: 'success'
      })
      await navigateTo(await pageAfterConnecting())
    } catch (error: any) {
      toast.add({
        title: failedTitle(),
        description: serverError(error) || p('failed_desc', 'Failed to connect to Liftosaur'),
        color: 'error'
      })
    } finally {
      connecting.value = false
    }
  }
</script>
