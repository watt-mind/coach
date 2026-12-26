<template>
  <div>
    <div v-if="loading" class="flex flex-col items-center gap-4 py-12">
      <UIcon name="i-ph-circle-notch-bold" class="size-8 animate-spin text-primary" />
      <p class="text-sm text-muted">{{ t('oauth_validating') }}</p>
    </div>

    <div v-else-if="error" class="text-center">
      <h1 class="public-title-small">
        {{ t('oauth_error_title') }}
      </h1>
      <p role="alert" class="mt-2 text-sm text-muted">{{ error }}</p>
      <UButton
        :label="t('oauth_go_back')"
        color="neutral"
        variant="outline"
        class="mt-6 min-h-11"
        @click="
          () => {
            void navigateTo('/dashboard')
          }
        "
      />
    </div>

    <div v-else-if="app" class="space-y-6">
      <div class="text-center">
        <UAvatar
          :src="app.logoUrl || undefined"
          :alt="app.name"
          size="3xl"
          icon="i-ph-package-bold"
        />
        <h1 class="public-title-small mt-4 break-words">
          {{ t('oauth_authorize_app', { app: app.name }) }}
        </h1>
        <p class="mt-1 text-sm text-muted">{{ t('oauth_wants_access') }}</p>
      </div>

      <div
        v-if="user"
        class="flex items-center justify-between gap-3 rounded-lg bg-muted px-3 py-2"
      >
        <div class="flex min-w-0 items-center gap-3">
          <UAvatar :src="user.image || undefined" :alt="user.name || undefined" size="sm" />
          <div class="min-w-0">
            <p class="truncate text-sm font-medium text-highlighted">{{ user.name }}</p>
            <p class="truncate text-xs text-muted">{{ user.email }}</p>
          </div>
        </div>
        <UButton
          :label="t('oauth_switch')"
          variant="ghost"
          color="neutral"
          class="min-h-11 shrink-0"
          @click="
            () => {
              void handleSwitchAccount()
            }
          "
        />
      </div>

      <div v-if="query.resource">
        <p class="text-xs font-medium text-muted">{{ t('oauth_resource') }}</p>
        <p class="break-all text-sm text-default">{{ query.resource }}</p>
      </div>

      <div v-if="parsedScopes.length" class="border-t border-default pt-4">
        <h2 class="text-sm font-semibold text-highlighted">{{ t('oauth_will_be_able') }}</h2>
        <ul class="mt-3 space-y-3">
          <li v-for="scope in parsedScopes" :key="scope.id" class="flex items-start gap-3">
            <UIcon :name="scope.icon" class="mt-0.5 size-5 shrink-0 text-muted" />
            <div class="min-w-0">
              <p class="break-words text-sm font-medium text-highlighted">{{ scope.title }}</p>
              <p class="text-sm text-muted">{{ scope.description }}</p>
            </div>
          </li>
        </ul>
      </div>

      <form
        :action="approveActionUrl"
        method="post"
        class="flex flex-col gap-3 border-t border-default pt-6"
        @submit="processing = true"
      >
        <button
          type="submit"
          name="action"
          value="approve"
          :disabled="processing"
          class="public-action inline-flex w-full items-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-70 bg-primary text-inverted hover:bg-primary/90"
        >
          <UIcon v-if="processing" name="i-ph-circle-notch-bold" class="mr-2 size-4 animate-spin" />
          <span>{{ t('oauth_authorize') }}</span>
        </button>
        <button
          type="submit"
          name="action"
          value="deny"
          :formaction="denyActionUrl"
          :disabled="processing"
          class="public-action inline-flex w-full items-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-70 border border-accented text-highlighted hover:bg-muted"
        >
          <span>{{ t('oauth_cancel') }}</span>
        </button>
      </form>

      <p v-if="sendsData" class="text-center text-sm text-muted">
        {{ t('oauth_where_to_find') }}
      </p>
      <p class="text-center text-xs text-muted">{{ t('oauth_footer') }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { useAppLogout } from '#imports'
  import { MCP_SCOPE_LABELS } from '#shared/oauth-scope-labels'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('auth')

  definePageMeta({
    layout: 'simple',
    middleware: 'oauth-auth'
  })

  const { data: authData } = useAuth()
  const { logout } = useAppLogout()
  const route = useRoute()

  const user = computed(() => authData.value?.user)
  const processing = ref(false)
  const query = route.query as any
  const clientId = computed(() => (query.client_id ? String(query.client_id) : null))

  const {
    data: app,
    pending: loading,
    error: appError
  } = await useAsyncData<any>(
    () => `oauth-authorize-app-${clientId.value ?? 'missing'}`,
    async () => {
      if (!clientId.value) return null
      return await $fetch<any, string & {}>('/api/oauth/authorize-details', {
        params: { client_id: clientId.value }
      })
    },
    { watch: [clientId] }
  )

  const error = computed<string | null>(() => {
    if (!clientId.value) return t.value('oauth_missing_client')
    if (appError.value) return serverError(appError.value) || t.value('oauth_load_failed')
    return null
  })
  const authorizeQuery = computed(() => {
    const params = new URLSearchParams()

    if (query.client_id) params.set('client_id', String(query.client_id))
    if (query.redirect_uri) params.set('redirect_uri', String(query.redirect_uri))
    if (query.scope) params.set('scope', String(query.scope))
    if (query.resource) params.set('resource', String(query.resource))
    if (query.state) params.set('state', String(query.state))
    if (query.code_challenge) params.set('code_challenge', String(query.code_challenge))
    if (query.code_challenge_method) {
      params.set('code_challenge_method', String(query.code_challenge_method))
    }

    return params.toString()
  })
  const approveActionUrl = computed(
    () => `/api/oauth/authorize?${authorizeQuery.value}&action=approve`
  )
  const denyActionUrl = computed(() => `/api/oauth/authorize?${authorizeQuery.value}&action=deny`)

  const scopeMap: Record<string, any> = MCP_SCOPE_LABELS

  // People who sign up inside another app may never have seen our site.
  const sendsData = computed(() =>
    /\b(workout|health|nutrition):write\b/.test(String(query.scope || ''))
  )

  // Only the MCP address gets no default scope from the server.
  const mcpResource = `${String(useRuntimeConfig().public.siteUrl).replace(/\/$/, '')}/mcp`

  const parsedScopes = computed(() => {
    const rawScope = String(query.scope || '').trim()
    const defaultScope = query.resource === mcpResource ? '' : 'profile:read'
    const scopes = (rawScope || defaultScope).split(/[\s,]+/).filter(Boolean)
    return scopes.map((s: string) => {
      const scope = scopeMap[s]
      if (!scope) {
        return {
          id: s,
          title: s,
          description: t.value('oauth_scope_unknown', { scope: s }),
          icon: 'i-ph-key-bold'
        }
      }
      const key = `oauth_scope_${s.replace(':', '_')}`
      return { ...scope, title: t.value(`${key}_title`), description: t.value(`${key}_desc`) }
    })
  })

  async function handleSwitchAccount() {
    // Redirect back to this page but with prompt=login
    const newQuery = { ...route.query, prompt: 'login' }
    const callbackUrl = useNuxtApp().$router.resolve({
      path: route.path,
      query: newQuery
    }).fullPath

    await logout(callbackUrl)
  }

  useHead({
    title: () => t.value('oauth_page_title'),
    meta: [
      {
        name: 'description',
        content: () => t.value('oauth_page_description')
      }
    ]
  })
</script>
