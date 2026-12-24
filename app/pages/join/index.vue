<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { buildAcquisitionContext } from '#shared/analytics-events'
  import type { AuthProvider } from '~/utils/auth-providers'

  const { t } = useTranslate('auth')
  const { signIn } = useAuth()
  const route = useRoute()
  const toast = useToast()
  const { trackSignupStarted, trackSignupFailed } = useAnalytics()

  definePageMeta({
    layout: 'public',
    middleware: ['guest'],
    auth: false
  })

  const acquisitionContext = computed(() => buildAcquisitionContext(route.query, 'join'))
  const callbackUrl = (route.query.callbackUrl as string) || '/dashboard'

  useSeoMeta({
    title: () => t.value('join.title'),
    ogTitle: () => t.value('join.seo_og_title'),
    description: () => t.value('join.seo_description'),
    ogDescription: () => t.value('join.seo_description'),
    ogImage: '/images/og-image.png',
    twitterCard: 'summary_large_image',
    twitterTitle: () => t.value('join.seo_og_title'),
    twitterDescription: () => t.value('join.seo_description'),
    twitterImage: '/images/og-image.png'
  })

  const pending = ref<AuthProvider | null>(null)

  async function startSignUp(provider: AuthProvider) {
    trackSignupStarted(provider, acquisitionContext.value)
    pending.value = provider
    try {
      await signIn(provider, { callbackUrl })
    } catch (error: unknown) {
      console.error(`${provider} signup error:`, error)
      const message = error instanceof Error ? error.message : ''
      toast.add({
        title: t.value('join.error_title'),
        description: message || t.value(`join.error_${provider}`),
        color: 'error'
      })
      trackSignupFailed(
        provider,
        'oauth_start',
        message.slice(0, 64) || 'unknown_error',
        acquisitionContext.value
      )
      pending.value = null
    }
  }
</script>

<template>
  <AuthSplitPage :title="t('join.title')" :text="t('join.form_subtitle')">
    <AuthProviderButtons class="mt-8" action="join" :pending="pending" @select="startSignUp" />

    <p class="mt-8 text-muted">
      {{ t('join.already_account') }}
      <NuxtLink
        :to="
          callbackUrl === '/dashboard'
            ? '/login'
            : `/login?callbackUrl=${encodeURIComponent(callbackUrl)}`
        "
        class="ms-1 inline-block py-2 font-semibold text-highlighted underline underline-offset-4"
        >{{ t('join.login') }}</NuxtLink
      >
    </p>
    <AuthTerms />
  </AuthSplitPage>
</template>
