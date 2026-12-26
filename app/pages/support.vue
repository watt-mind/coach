<template>
  <div>
    <section class="brand-surface bg-default">
      <div class="public-wrap py-10 lg:py-16">
        <h1 class="public-title">{{ t('title') }}</h1>
        <p class="public-lead mt-4">{{ t('subtitle') }}</p>
      </div>
    </section>

    <section class="public-section">
      <div class="public-wrap">
        <div class="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div
            v-for="channel in channels"
            :key="channel.id"
            class="flex flex-col items-start rounded-xl border border-default bg-default p-4 sm:p-5"
          >
            <h2 class="text-lg font-semibold text-highlighted">{{ t(`${channel.id}.title`) }}</h2>
            <p class="mt-2 mb-6 text-muted">{{ t(`${channel.id}.desc`) }}</p>
            <UButton
              :to="channel.to"
              :target="channel.external ? '_blank' : undefined"
              :icon="channel.icon"
              color="neutral"
              variant="outline"
              size="xl"
              class="public-action mt-auto"
            >
              {{ t(`${channel.id}.btn`) }}
            </UButton>
          </div>
        </div>

        <div
          class="mt-4 grid gap-6 rounded-xl border border-default bg-default p-5 sm:p-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-10"
        >
          <h2 class="text-lg font-semibold text-highlighted">{{ t('form.title') }}</h2>

          <UForm
            :state="form"
            :validate="validate"
            :validate-on="['input']"
            novalidate
            class="grid grid-cols-1 gap-6 md:grid-cols-2"
            @submit="sendMessage"
            @error="focusFirstError"
          >
            <template v-if="!isAuthenticated">
              <UFormField :label="t('form.name')" name="name" required>
                <UInput
                  v-model="form.name"
                  :placeholder="t('form.name_placeholder')"
                  size="xl"
                  class="w-full"
                />
              </UFormField>
              <UFormField :label="t('form.email')" name="email" required>
                <UInput
                  v-model="form.email"
                  type="email"
                  :placeholder="translate('form.email_placeholder', 'your@email.com')"
                  size="xl"
                  class="w-full"
                />
              </UFormField>
            </template>
            <p v-else class="text-muted md:col-span-2">
              {{ t('form.sending_as') }} <strong>{{ user?.name || user?.email }}</strong>
            </p>

            <UFormField :label="t('form.subject')" name="subject" required class="md:col-span-2">
              <UInput
                v-model="form.subject"
                :placeholder="t('form.subject_placeholder')"
                size="xl"
                class="w-full"
              />
            </UFormField>

            <UFormField :label="t('form.message')" name="message" required class="md:col-span-2">
              <UTextarea
                v-model="form.message"
                :rows="5"
                :maxlength="5000"
                :placeholder="t('form.message_placeholder')"
                size="xl"
                class="w-full"
              />
            </UFormField>

            <div class="md:col-span-2">
              <UButton type="submit" :loading="loading" size="xl" class="public-action">{{
                t('form.submit')
              }}</UButton>
            </div>
          </UForm>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('support')
  const { serverError } = useServerMessage()
  const SUPPORT_EMAIL = 'support@coachwatts.com'
  function translate(key: string, fallback?: string): string {
    if (typeof t.value !== 'function') return fallback || key
    const translated = t.value(key)
    return translated === key ? fallback || key : translated
  }
  const { status, data: session } = useAuth()
  const isAuthenticated = computed(() => status.value === 'authenticated')
  const user = computed(() => session.value?.user)
  const toast = useToast()

  const channels = [
    {
      id: 'community',
      to: 'https://discord.gg/dPYkzg49T9',
      external: true,
      icon: 'i-simple-icons-discord'
    },
    {
      id: 'github',
      to: 'https://github.com/watt-mind/coach/issues',
      external: true,
      icon: 'i-simple-icons-github'
    },
    {
      id: 'email',
      to: `mailto:${SUPPORT_EMAIL}`,
      external: false,
      icon: 'i-ph-envelope-simple-bold'
    }
  ]

  const loading = ref(false)
  const form = reactive({
    name: '',
    email: '',
    subject: '',
    message: ''
  })

  const { t: tCommon } = useTranslate('common')
  const validate = () =>
    requiredFieldErrors(
      form,
      isAuthenticated.value ? ['subject', 'message'] : ['name', 'email', 'subject', 'message'],
      { required: tCommon.value('validation_required'), email: tCommon.value('validation_email') }
    )

  async function sendMessage() {
    loading.value = true
    try {
      await $fetch<any, string & {}>('/api/support/send', {
        method: 'POST',
        body: form
      })
      toast.add({ title: translate('toast.success'), color: 'success' })
      form.subject = ''
      form.message = ''
      if (!isAuthenticated.value) {
        form.name = ''
        form.email = ''
      }
    } catch (error: any) {
      // The limit says when to try again; every other failure gets the address to write to.
      const status = error?.statusCode || error?.response?.status
      toast.add({
        title: translate('toast.error'),
        description:
          (status === 429 && serverError(error)) ||
          t.value('toast.send_failed', { address: SUPPORT_EMAIL }),
        color: 'error'
      })
    } finally {
      loading.value = false
    }
  }

  definePageMeta({
    layout: 'public',
    auth: false
  })

  useHead({
    title: () => translate('meta_title', 'Support'),
    meta: [
      {
        name: 'description',
        content: () =>
          translate(
            'meta_description',
            'Get help with Coach Watts. Join our Discord community or contact our support team.'
          )
      }
    ]
  })
</script>
