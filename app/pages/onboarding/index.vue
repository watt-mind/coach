<template>
  <div>
    <div class="mb-8 text-center">
      <h1 class="public-title-small mb-3">
        {{ consentTitle }}
      </h1>
      <p class="mx-auto max-w-sm text-muted">
        {{ isDeveloperAccount ? t('developer.switch_hint') : consentSubtitle }}
      </p>
    </div>

    <form class="space-y-6" @submit.prevent="submitConsent">
      <div class="space-y-4">
        <div
          data-mouse-shortcut
          class="cursor-pointer rounded-xl border p-4 transition-colors"
          :class="acceptedTerms ? 'border-primary bg-primary/10' : 'border-accented'"
          @click="acceptedTerms = !acceptedTerms"
        >
          <UCheckbox
            v-model="acceptedTerms"
            :aria-label="consentTermsLabel"
            name="terms"
            aria-required="true"
            @click.stop
          >
            <template #label>
              <span class="font-medium text-highlighted">{{ consentTermsLabel }}</span>
            </template>
          </UCheckbox>
          <p class="mt-3 pl-7 text-sm text-muted">
            {{ consentTermsAgree }}
            <a
              href="/terms"
              target="_blank"
              class="font-medium text-primary underline underline-offset-4"
              @click.stop
              @keydown.enter.stop
              @keydown.space.stop
              >{{ consentTermsLink }}</a
            >
            {{ consentTermsAnd }}
            <a
              href="/privacy"
              target="_blank"
              class="font-medium text-primary underline underline-offset-4"
              @click.stop
              @keydown.enter.stop
              @keydown.space.stop
              >{{ consentPrivacyLink }}</a>.
          </p>
        </div>

        <div
          data-mouse-shortcut
          class="cursor-pointer rounded-xl border p-4 transition-colors"
          :class="acceptedHealth ? 'border-primary bg-primary/10' : 'border-accented'"
          @click="acceptedHealth = !acceptedHealth"
        >
          <UCheckbox
            v-model="acceptedHealth"
            :aria-label="consentHealthLabel"
            name="health"
            aria-required="true"
            @click.stop
          >
            <template #label>
              <span class="font-medium text-highlighted">
                {{ consentHealthLabel }}
              </span>
            </template>
          </UCheckbox>
          <p class="mt-3 pl-7 text-sm text-muted">
            {{ consentHealthHelp }}
          </p>
        </div>
      </div>

      <p v-if="!isValid" class="text-sm text-muted" role="status">
        {{ consentValidationHint }}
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
        {{ isValid ? consentSubmitReady : consentSubmitDisabled }}
      </UButton>

      <p class="text-center text-sm">
        <NuxtLink
          :to="
            isDeveloperAccount
              ? '/developer'
              : { path: '/onboarding/developer', query: route.query }
          "
          class="text-muted underline underline-offset-4 hover:text-highlighted"
        >
          {{ isDeveloperAccount ? t('developer.keep_link') : t('developer.signup_link') }}
        </NuxtLink>
      </p>
    </form>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate, useTolgee } from '@tolgee/vue'
  import { PRIVACY_POLICY_VERSION, TERMS_OF_SERVICE_VERSION } from '#shared/policy-versions'
  import { sanitizeCallbackUrl } from '#shared/safe-callback-url'
  import { LOCALE_COOKIE_NAME, normalizeUiLocale } from '#shared/ui-locale'

  definePageMeta({
    layout: 'simple',
    middleware: 'auth'
  })

  const { t } = useTranslate('onboarding')
  const { serverError } = useServerMessage()
  const tolgee = useTolgee(['language'])
  const localeCookie = useCookie(LOCALE_COOKIE_NAME, { maxAge: 60 * 60 * 24 * 365 })
  const route = useRoute()
  const { data: session, refresh } = useAuth()
  const toast = useToast()
  const { trackConsentViewed, trackConsentCompleted } = useAnalytics()

  function resolveConsentUiLanguage() {
    return (
      normalizeUiLocale(tolgee.value.getLanguage()) ??
      normalizeUiLocale(localeCookie.value) ??
      undefined
    )
  }

  const isDeveloperAccount = computed(() => !!session.value?.user?.isDeveloperAccount)

  const acceptedTerms = ref(false)
  const acceptedHealth = ref(false)
  const loading = ref(false)
  const consentViewedAt = ref<number | null>(null)

  const isValid = computed(() => acceptedTerms.value && acceptedHealth.value)

  const postConsentDestination = computed(() => sanitizeCallbackUrl(route.query.redirect))

  const translateOrFallback = (key: string, fallback: string) =>
    computed(() => {
      const translated = t.value(key)
      return translated === key ? fallback : translated
    })

  const consentTitle = translateOrFallback('consent.title', 'Welcome to Coach Watts')
  const consentSubtitle = translateOrFallback(
    'consent.subtitle',
    'Coach Watts needs your agreement before it can read your workouts and coach you.'
  )
  const consentTermsLabel = translateOrFallback('consent.terms_label', 'Accept Legal Terms')
  const consentTermsAgree = translateOrFallback('consent.terms_agree', 'I agree to the')
  const consentTermsLink = translateOrFallback('consent.terms_link', 'Terms of Service')
  const consentTermsAnd = translateOrFallback('consent.terms_and', 'and')
  const consentPrivacyLink = translateOrFallback('consent.privacy_link', 'Privacy Policy')
  const consentHealthLabel = translateOrFallback(
    'consent.health_label',
    'Consent to health data processing (required)'
  )
  const consentHealthHelp = translateOrFallback(
    'consent.health_help',
    'I explicitly consent to the processing of my health and biometric data (HR, power, location) so Coach Watts can generate personalized AI coaching.'
  )
  const consentValidationHint = translateOrFallback(
    'consent.validation_hint',
    'Both required consent checkboxes must be selected before you can continue.'
  )
  const consentSubmitReady = translateOrFallback('consent.submit_ready', 'Accept and continue')
  const consentSubmitDisabled = translateOrFallback(
    'consent.submit_disabled',
    'Accept required consent to continue'
  )
  const consentErrorTitle = translateOrFallback('consent.error_title', 'Failed to save consent')
  const consentErrorDescription = translateOrFallback(
    'consent.error_description',
    'Please try again.'
  )

  useHead({
    title: computed(() => {
      const pageTitle = t.value('consent.page_title')
      return pageTitle === 'consent.page_title' ? 'Consent' : pageTitle
    }),
    meta: [{ name: 'robots', content: 'noindex' }]
  })

  onMounted(() => {
    consentViewedAt.value = Date.now()
    trackConsentViewed(TERMS_OF_SERVICE_VERSION, PRIVACY_POLICY_VERSION)
  })

  async function submitConsent() {
    if (!isValid.value) return

    loading.value = true
    try {
      const uiLanguage = resolveConsentUiLanguage()

      await $fetch<any, string & {}>('/api/user/consent', {
        method: 'POST',
        body: {
          termsVersion: TERMS_OF_SERVICE_VERSION,
          privacyPolicyVersion: PRIVACY_POLICY_VERSION,
          healthConsentAccepted: true,
          ...(uiLanguage ? { uiLanguage } : {})
        }
      })

      if (uiLanguage && localeCookie.value !== uiLanguage) {
        localeCookie.value = uiLanguage
      }

      await refresh()

      const secondsSinceView =
        consentViewedAt.value === null
          ? undefined
          : Math.max(0, Math.round((Date.now() - consentViewedAt.value) / 1000))

      trackConsentCompleted(TERMS_OF_SERVICE_VERSION, PRIVACY_POLICY_VERSION, secondsSinceView)
      await navigateTo(postConsentDestination.value)
    } catch (error: unknown) {
      console.error('Failed to save consent:', error)
      toast.add({
        title: consentErrorTitle.value,
        description: serverError(error) || consentErrorDescription.value,
        color: 'error'
      })
    } finally {
      loading.value = false
    }
  }
</script>
