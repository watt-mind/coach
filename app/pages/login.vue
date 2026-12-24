<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import type { AuthProvider } from '~/utils/auth-providers'

  const { t } = useTranslate('auth')
  const { signIn } = useAuth()
  const route = useRoute()
  const toast = useToast()
  const { trackLogin } = useAnalytics()

  definePageMeta({
    layout: 'public',
    middleware: ['guest'],
    auth: false
  })

  const accountNotLinked = computed(() => route.query.error === 'OAuthAccountNotLinked')
  const callbackUrl = (route.query.callbackUrl as string) || '/dashboard'

  useSeoMeta({
    title: () => t.value('login.seo_title'),
    ogTitle: () => t.value('login.seo_og_title'),
    description: () => t.value('login.seo_description'),
    ogDescription: () => t.value('login.seo_description'),
    ogImage: '/images/og-image.png',
    twitterCard: 'summary_large_image',
    twitterTitle: () => t.value('login.seo_og_title'),
    twitterDescription: () => t.value('login.seo_description'),
    twitterImage: '/images/og-image.png'
  })

  const pending = ref<AuthProvider | null>(null)

  async function startSignIn(provider: AuthProvider) {
    trackLogin(provider)
    pending.value = provider
    try {
      await signIn(provider, { callbackUrl })
    } catch (error: any) {
      toast.add({
        title: t.value('login.error_title'),
        description: error.message || t.value(`login.error_${provider}`),
        color: 'error'
      })
      pending.value = null
    }
  }
</script>

<template>
  <AuthSplitPage :title="t('login.heading')" :text="t('login.form_subtitle')">
    <UAlert
      v-if="accountNotLinked"
      role="alert"
      class="mt-6"
      color="error"
      variant="subtle"
      icon="i-ph-warning-circle-bold"
      :description="t('login.error_account_not_linked')"
    />

    <AuthProviderButtons class="mt-8" action="login" :pending="pending" @select="startSignIn" />

    <p class="mt-8 text-muted">
      {{ t('login.new_athlete') }}
      <NuxtLink
        :to="
          callbackUrl === '/dashboard'
            ? '/join'
            : `/join?callbackUrl=${encodeURIComponent(callbackUrl)}`
        "
        class="ms-1 inline-block py-2 font-semibold text-highlighted underline underline-offset-4"
        >{{ t('login.create_account') }}</NuxtLink
      >
    </p>
    <AuthTerms />
  </AuthSplitPage>
</template>
