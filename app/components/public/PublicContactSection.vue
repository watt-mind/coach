<template>
  <PublicPageSection
    v-if="contactMethods.length || hasForm || ownerMode"
    :title="title || t('pp_contact')"
    :intro="intro"
  >
    <template v-if="hasForm" #aside>
      <PublicContactMethods :methods="contactMethods" class="mt-8" />
      <p v-if="!contactMethods.length && ownerMode" class="mt-6 text-muted">
        {{ t('pp_contact_owner_empty') }}
      </p>
    </template>

    <div v-if="hasForm" class="relative rounded-xl border border-default bg-default p-5 @2xl:p-8">
      <h3 class="text-xl font-semibold break-words text-highlighted">{{ formTitle }}</h3>
      <p v-if="formIntro" class="mt-2 break-words text-muted">{{ formIntro }}</p>

      <UForm
        :state="formState"
        :validate="validate"
        :validate-on="['input']"
        novalidate
        class="mt-6 space-y-5"
        @submit="submitForm"
        @error="focusFirstError"
      >
        <input
          v-model="formState.website"
          type="text"
          name="website"
          tabindex="-1"
          autocomplete="off"
          class="pointer-events-none absolute opacity-0"
          aria-hidden="true"
        />
        <div class="grid gap-5 @2xl:grid-cols-2">
          <UFormField :label="t('pp_name')">
            <UInput
              v-model="formState.name"
              size="xl"
              autocomplete="name"
              class="w-full"
              :ui="{ base: 'min-h-11' }"
              :placeholder="t('pp_your_name')"
            />
          </UFormField>
          <UFormField :label="t('pp_email')" name="email" required>
            <UInput
              v-model="formState.email"
              type="email"
              size="xl"
              autocomplete="email"
              class="w-full"
              :ui="{ base: 'min-h-11' }"
              placeholder="your@email.com"
            />
          </UFormField>
        </div>

        <UFormField :label="t('pp_subject')">
          <UInput
            v-model="formState.subject"
            size="xl"
            class="w-full"
            :ui="{ base: 'min-h-11' }"
            :placeholder="role === 'coach' ? t('pp_subject_placeholder') : undefined"
          />
        </UFormField>

        <UFormField :label="t('pp_message')" name="message" required>
          <UTextarea
            v-model="formState.message"
            :rows="6"
            size="xl"
            class="w-full"
            :placeholder="role === 'coach' ? t('pp_message_placeholder') : undefined"
          />
        </UFormField>

        <div class="flex flex-wrap items-center justify-between gap-4">
          <p class="text-sm text-muted">{{ t('pp_email_required_note') }}</p>
          <UButton size="xl" class="public-action" type="submit" :loading="sending">
            {{ submitLabel }}
          </UButton>
        </div>
      </UForm>
    </div>
    <PublicContactMethods v-else-if="contactMethods.length" :methods="contactMethods" />
    <p v-else class="text-muted">{{ t('pp_contact_owner_empty') }}</p>
  </PublicPageSection>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import PublicContactMethods from './PublicContactMethods.vue'
  import PublicPageSection from './PublicPageSection.vue'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('public-coach')
  const props = withDefaults(
    defineProps<{
      role: 'coach' | 'athlete'
      slug: string
      title?: string
      intro?: string | null
      content?: Record<string, any> | null
      ownerMode?: boolean
    }>(),
    {
      title: undefined,
      intro: null,
      content: () => ({}),
      ownerMode: false
    }
  )

  const toast = useToast()
  const sending = ref(false)
  const formState = reactive({
    name: '',
    email: '',
    subject: '',
    message: '',
    website: ''
  })

  const normalizedContent = computed(() => ({
    methods: Array.isArray(props.content?.methods) ? props.content.methods : [],
    formEnabled: Boolean(props.content?.formEnabled),
    formTitle: typeof props.content?.formTitle === 'string' ? props.content.formTitle : null,
    formIntro: typeof props.content?.formIntro === 'string' ? props.content.formIntro : null,
    submitLabel: typeof props.content?.submitLabel === 'string' ? props.content.submitLabel : null
  }))

  const contactMethods = computed(() =>
    normalizedContent.value.methods.filter((item: any) => item?.value)
  )
  const hasForm = computed(() => normalizedContent.value.formEnabled)
  const formTitle = computed(
    () => normalizedContent.value.formTitle || t.value('pp_send_a_message')
  )
  const formIntro = computed(
    () => normalizedContent.value.formIntro || t.value('pp_contact_form_intro')
  )
  const submitLabel = computed(
    () => normalizedContent.value.submitLabel || t.value('pp_send_message')
  )

  const { t: tCommon } = useTranslate('common')
  const validate = () =>
    requiredFieldErrors(formState, ['email', 'message'], {
      required: tCommon.value('validation_required'),
      email: tCommon.value('validation_email')
    })

  async function submitForm() {
    sending.value = true
    try {
      await $fetch<any, string & {}>('/api/public/contact', {
        method: 'POST',
        body: {
          role: props.role,
          slug: props.slug,
          name: formState.name || null,
          email: formState.email.trim(),
          subject: formState.subject || null,
          message: formState.message.trim(),
          website: formState.website || ''
        }
      })

      formState.name = ''
      formState.email = ''
      formState.subject = ''
      formState.message = ''
      formState.website = ''

      toast.add({
        title: t.value('pp_message_sent'),
        description: t.value('pp_message_sent_desc'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('pp_message_failed'),
        description: serverError(error) || t.value('pp_try_again_shortly'),
        color: 'error'
      })
    } finally {
      sending.value = false
    }
  }
</script>
