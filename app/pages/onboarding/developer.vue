<template>
  <div>
    <div class="mb-8 text-center">
      <h1 class="public-title-small mb-3">
        {{ t('developer.title') }}
      </h1>
      <p class="mx-auto max-w-sm text-muted">
        {{ t('developer.subtitle') }}
      </p>
    </div>

    <form class="space-y-6" @submit.prevent="submitStatement">
      <div class="space-y-4">
        <div
          class="rounded-xl border p-4 transition-colors"
          :class="acceptedTerms ? 'border-primary bg-primary/10' : 'border-accented'"
        >
          <UCheckbox
            v-model="acceptedTerms"
            name="terms"
            aria-required="true"
            :label="t('consent.terms_label')"
          />
          <p class="mt-3 pl-7 text-sm text-muted">
            {{ t('consent.terms_agree') }}
            <a
              href="/terms"
              target="_blank"
              class="font-medium text-primary underline underline-offset-4"
              >{{ t('consent.terms_link') }}</a
            >
            {{ t('consent.terms_and') }}
            <a
              href="/privacy"
              target="_blank"
              class="font-medium text-primary underline underline-offset-4"
              >{{ t('consent.privacy_link') }}</a>.
          </p>
        </div>

        <div
          class="rounded-xl border p-4 transition-colors"
          :class="testDataOnly ? 'border-primary bg-primary/10' : 'border-accented'"
        >
          <UCheckbox
            v-model="testDataOnly"
            name="test-data"
            aria-required="true"
            :label="t('developer.statement_label')"
          />
          <p class="mt-3 pl-7 text-sm text-muted">
            {{ t('developer.statement_help') }}
          </p>
        </div>
      </div>

      <p class="text-sm text-muted">
        {{ t('developer.limits') }}
      </p>

      <UButton
        type="submit"
        block
        size="xl"
        :color="isValid ? 'primary' : 'neutral'"
        :variant="isValid ? 'solid' : 'soft'"
        :disabled="!isValid"
        :loading="loading"
        class="public-action"
      >
        {{ isValid ? t('developer.submit') : t('consent.submit_disabled') }}
      </UButton>

      <p class="text-center text-sm">
        <NuxtLink
          :to="{ path: '/onboarding', query: route.query }"
          class="font-medium text-primary underline underline-offset-4"
        >
          {{ t('developer.athlete_link') }}
        </NuxtLink>
      </p>
    </form>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import {
    DEVELOPER_STATEMENT_VERSION,
    PRIVACY_POLICY_VERSION,
    TERMS_OF_SERVICE_VERSION
  } from '#shared/policy-versions'
  import { sanitizeCallbackUrl } from '#shared/safe-callback-url'

  definePageMeta({
    layout: 'simple',
    middleware: 'auth'
  })

  const { t } = useTranslate('onboarding')
  const { serverError } = useServerMessage()
  const route = useRoute()
  const { refresh } = useAuth()
  const toast = useToast()

  const acceptedTerms = ref(false)
  const testDataOnly = ref(false)
  const loading = ref(false)
  const isValid = computed(() => acceptedTerms.value && testDataOnly.value)

  useHead({
    title: computed(() => t.value('developer.title')),
    meta: [{ name: 'robots', content: 'noindex' }]
  })

  async function submitStatement() {
    if (!isValid.value) return

    loading.value = true
    try {
      await $fetch<any, string & {}>('/api/user/developer-account', {
        method: 'POST',
        body: {
          termsVersion: TERMS_OF_SERVICE_VERSION,
          privacyPolicyVersion: PRIVACY_POLICY_VERSION,
          statementVersion: DEVELOPER_STATEMENT_VERSION,
          termsAccepted: acceptedTerms.value,
          testDataOnly: testDataOnly.value
        }
      })
      await refresh()
      await navigateTo(
        route.query.redirect ? sanitizeCallbackUrl(route.query.redirect) : '/developer'
      )
    } catch (error: unknown) {
      toast.add({
        title: t.value('consent.error_title'),
        description: serverError(error) || t.value('consent.error_description'),
        color: 'error'
      })
    } finally {
      loading.value = false
    }
  }
</script>
