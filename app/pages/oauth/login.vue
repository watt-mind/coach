<template>
  <div>
    <div v-if="loadingApp" class="flex flex-col items-center gap-4 py-12">
      <UIcon name="i-ph-circle-notch-bold" class="size-8 animate-spin text-primary" />
      <p class="text-sm text-muted">{{ t('oauth_loading') }}</p>
    </div>

    <div v-else class="space-y-6">
      <div class="text-center">
        <UAvatar
          v-if="app"
          :src="app.logoUrl || undefined"
          :alt="app.name"
          size="3xl"
          icon="i-ph-package-bold"
          class="mb-4"
        />
        <h1 class="public-title-small">
          {{ t('oauth_login_heading') }}
        </h1>
        <p v-if="app" class="mt-1 text-sm text-muted">
          {{ continueTo[0]
          }}<span class="break-words font-semibold text-highlighted">{{ app.name }}</span
          >{{ continueTo[1] }}
        </p>
      </div>

      <UAlert
        v-if="providerErrorMessage"
        role="alert"
        color="error"
        variant="subtle"
        icon="i-ph-warning-circle-bold"
        :title="t('oauth_login_error_title')"
        :description="providerErrorMessage"
      />

      <div v-if="status === 'authenticated' && user" class="space-y-3">
        <div class="rounded-lg bg-muted p-3">
          <p class="mb-2 text-xs font-medium text-muted">{{ t('oauth_login_signed_in_as') }}</p>
          <div class="flex items-center gap-3">
            <UAvatar :src="user.image || undefined" :alt="user.name || undefined" size="md" />
            <div class="min-w-0">
              <p class="truncate text-sm font-medium text-highlighted">{{ user.name }}</p>
              <p class="truncate text-xs text-muted">{{ user.email }}</p>
            </div>
          </div>
        </div>
        <UButton
          :label="t('oauth_login_continue_account')"
          color="primary"
          block
          size="xl"
          class="public-action"
          @click="
            () => {
              void navigateTo(callbackUrl, { external: true })
            }
          "
        />
        <p class="text-center text-xs text-muted">{{ t('oauth_login_or_other') }}</p>
      </div>

      <div class="space-y-3">
        <UButton
          v-if="appleSignInEnabled"
          block
          size="xl"
          icon="i-simple-icons-apple"
          color="neutral"
          :variant="status === 'authenticated' ? 'outline' : 'solid'"
          class="public-action"
          :loading="loadingApple"
          @click="
            () => {
              void handleLogin('apple')
            }
          "
        >
          {{ t('oauth_login_apple') }}
        </UButton>

        <UButton
          block
          size="xl"
          icon="i-simple-icons-google"
          color="neutral"
          variant="outline"
          class="public-action"
          :loading="loadingGoogle"
          @click="
            () => {
              void handleLogin('google')
            }
          "
        >
          {{ t('oauth_login_google') }}
        </UButton>

        <UButton
          v-if="intervalsOauthEnabled"
          block
          size="xl"
          color="neutral"
          variant="outline"
          class="public-action"
          :loading="loadingIntervals"
          @click="
            () => {
              void handleLogin('intervals')
            }
          "
        >
          <template #leading>
            <img
              src="/images/logos/intervals.png"
              :alt="t('oauth_intervals_logo')"
              width="20"
              height="20"
              class="size-5"
            />
          </template>
          {{ t('oauth_login_intervals') }}
        </UButton>
      </div>

      <div class="text-center">
        <UButton
          :label="t('oauth_cancel')"
          color="neutral"
          variant="ghost"
          class="min-h-11"
          @click="
            () => {
              void handleCancel()
            }
          "
        />
      </div>

      <p class="text-center text-xs text-muted">
        {{ t('oauth_login_consent', { app: app?.name || t('oauth_this_application') }) }}
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { sanitizeCallbackUrl } from '#shared/safe-callback-url'

  const { t } = useTranslate('auth')

  const { status, data: authData, signIn } = useAuth()
  const route = useRoute()
  const toast = useToast()

  definePageMeta({
    layout: 'simple',
    auth: false
  })

  const runtimeConfig = useRuntimeConfig()
  const appleSignInEnabled = computed(() => Boolean(runtimeConfig.public.appleSignInEnabled))
  const intervalsOauthEnabled = computed(() => runtimeConfig.public.intervalsOauthEnabled !== false)

  const continueTo = computed(() =>
    t.value('oauth_login_continue_to', { app: '\u0000' }).split('\u0000')
  )

  const providerErrorCode = computed(() => {
    const value = Array.isArray(route.query.error) ? route.query.error[0] : route.query.error
    return typeof value === 'string' ? value : null
  })
  const providerErrorMessage = computed(() => {
    switch (providerErrorCode.value) {
      case 'AccessDenied':
        return t.value('oauth_login_error_denied')
      case 'OAuthAccountNotLinked':
        return t.value('oauth_login_error_not_linked')
      case 'OAuthSignin':
      case 'OAuthCallback':
      case 'OAuthCreateAccount':
        return t.value('oauth_login_error_unfinished')
      default:
        return providerErrorCode.value ? t.value('oauth_login_error_unexpected') : null
    }
  })

  const user = computed(() => authData.value?.user)
  const loadingApple = ref(false)
  const loadingGoogle = ref(false)
  const loadingIntervals = ref(false)

  const callbackUrl = sanitizeCallbackUrl(route.query.callbackUrl)

  // Extract client_id from callbackUrl on both server and client.
  const clientId = computed(() => {
    try {
      const url = new URL(callbackUrl, 'https://placeholder.local')
      return url.searchParams.get('client_id')
    } catch {
      return null
    }
  })

  const { data: app, pending: loadingApp } = await useAsyncData<any>(
    () => `oauth-login-app-${clientId.value ?? 'none'}`,
    async () => {
      if (!clientId.value) return null
      try {
        return await $fetch<any, string & {}>('/api/oauth/authorize-details', {
          params: { client_id: clientId.value }
        })
      } catch (err: any) {
        console.error('Failed to load app details:', err)
        return null
      }
    },
    { watch: [clientId] }
  )

  async function handleLogin(provider: 'apple' | 'google' | 'intervals') {
    if (provider === 'apple') loadingApple.value = true
    else if (provider === 'google') loadingGoogle.value = true
    else loadingIntervals.value = true

    try {
      // Force account selection for Google; Apple ignores prompt but accepts the call.
      await signIn(provider, {
        callbackUrl,
        ...(provider === 'google' ? { prompt: 'select_account' } : {})
      })
    } catch (error: any) {
      toast.add({
        title: t.value('oauth_login_failed_title'),
        description: error.message || t.value('oauth_login_failed_desc', { provider }),
        color: 'error'
      })
      loadingApple.value = false
      loadingGoogle.value = false
      loadingIntervals.value = false
    }
  }

  function oauthCancellationPath(): string | null {
    try {
      const url = new URL(callbackUrl, window.location.origin)
      if (
        url.origin !== window.location.origin ||
        (url.pathname !== '/api/oauth/authorize' && url.pathname !== '/oauth/authorize')
      ) {
        return null
      }
      url.pathname = '/api/oauth/authorize'
      if (!url.searchParams.get('response_type')) {
        url.searchParams.set('response_type', 'code')
      }
      url.searchParams.set('action', 'deny')
      return `${url.pathname}${url.search}`
    } catch {
      return null
    }
  }

  async function handleCancel() {
    const cancellationPath = oauthCancellationPath()
    if (clientId.value && cancellationPath) {
      await navigateTo(cancellationPath, { external: true })
      return
    }
    await navigateTo('/dashboard')
  }

  useHead({
    title: () => t.value('oauth_login_page_title'),
    meta: [
      {
        name: 'description',
        content: () => t.value('oauth_login_page_description')
      }
    ]
  })
</script>
