<template>
  <div class="min-h-dvh bg-neutral-50 dark:bg-neutral-950 flex items-center justify-center p-4">
    <UCard class="w-full max-w-md">
      <div v-if="loading" class="py-12 flex flex-col items-center gap-4">
        <UIcon name="i-ph-circle-notch-bold" class="w-10 h-10 animate-spin text-primary" />
        <p class="text-sm text-gray-500 font-medium">{{ t('oauth_validating') }}</p>
      </div>

      <div v-else-if="error" class="py-6 text-center">
        <UIcon name="i-ph-warning-circle-bold" class="w-12 h-12 text-red-500 mx-auto mb-4" />
        <h2 class="text-xl font-bold text-gray-900 dark:text-white">
          {{ t('oauth_error_title') }}
        </h2>
        <p class="text-sm text-gray-600 dark:text-gray-400 mt-2 font-medium">{{ error }}</p>
        <UButton
          :label="t('oauth_go_back')"
          variant="link"
          class="mt-6"
          @click="
            () => {
              void navigateTo('/dashboard')
            }
          "
        />
      </div>

      <div v-else-if="app" class="space-y-6">
        <div class="flex flex-col items-center gap-4 text-center">
          <div class="flex items-center gap-3">
            <img src="/media/logo.svg" alt="Coach Watts" class="size-10 object-contain" />
            <UIcon name="i-ph-plus-bold" class="text-gray-400 w-4 h-4" />
            <UAvatar
              :src="app.logoUrl || undefined"
              :alt="app.name"
              size="lg"
              icon="i-ph-package-bold"
            />
          </div>
          <div>
            <h1 class="text-xl font-bold text-gray-900 dark:text-white">
              {{ t('oauth_authorize_app', { app: app.name }) }}
            </h1>
            <p class="text-sm text-gray-500 dark:text-gray-400 mt-1 font-medium">
              {{ t('oauth_wants_access') }}
            </p>
          </div>
        </div>

        <USeparator />

        <!-- Current User Info -->
        <div
          v-if="user"
          class="flex items-center justify-between px-3 py-2 bg-gray-50 dark:bg-gray-800/50 rounded-lg border border-gray-100 dark:border-gray-700"
        >
          <div class="flex items-center gap-2 overflow-hidden">
            <UAvatar :src="user.image || undefined" :alt="user.name || undefined" size="xs" />
            <div class="flex flex-col min-w-0">
              <p class="text-xs font-bold text-gray-900 dark:text-white truncate">
                {{ user.name }}
              </p>
              <p class="text-[10px] text-gray-500 dark:text-gray-400 truncate">{{ user.email }}</p>
            </div>
          </div>
          <UButton
            :label="t('oauth_switch')"
            variant="ghost"
            size="xs"
            color="neutral"
            class="text-[10px] font-bold"
            @click="
              () => {
                void handleSwitchAccount()
              }
            "
          />
        </div>

        <USeparator />

        <div
          v-if="query.resource"
          class="rounded-lg border border-gray-100 dark:border-gray-700 px-3 py-2"
        >
          <p class="text-[10px] font-bold uppercase tracking-widest text-gray-500">
            {{ t('oauth_resource') }}
          </p>
          <p class="text-xs font-medium text-gray-700 dark:text-gray-300 break-all">
            {{ query.resource }}
          </p>
        </div>

        <div class="space-y-3">
          <p class="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-widest">
            {{ t('oauth_will_be_able') }}
          </p>
          <ul class="space-y-3">
            <li v-for="scope in parsedScopes" :key="scope.id" class="flex items-start gap-3">
              <div class="p-1.5 bg-primary-50 dark:bg-primary-900/20 rounded-lg">
                <UIcon :name="scope.icon" class="w-4 h-4 text-primary-600 dark:text-primary-400" />
              </div>
              <div>
                <p class="text-sm font-bold text-gray-900 dark:text-white">{{ scope.title }}</p>
                <p class="text-xs text-gray-500 dark:text-gray-400 leading-relaxed font-medium">
                  {{ scope.description }}
                </p>
              </div>
            </li>
          </ul>
        </div>

        <USeparator />

        <form
          :action="approveActionUrl"
          method="post"
          class="flex flex-col gap-3"
          @submit="processing = true"
        >
          <button
            type="submit"
            name="action"
            value="approve"
            :disabled="processing"
            class="inline-flex w-full items-center justify-center rounded-md bg-primary px-4 py-3 text-sm font-bold text-inverted shadow-xs transition-opacity disabled:cursor-not-allowed disabled:opacity-70"
          >
            <UIcon
              v-if="processing"
              name="i-ph-circle-notch-bold"
              class="mr-2 h-4 w-4 animate-spin"
            />
            <span>{{ t('oauth_authorize') }}</span>
          </button>
          <button
            type="submit"
            name="action"
            value="deny"
            :formaction="denyActionUrl"
            :disabled="processing"
            class="inline-flex w-full items-center justify-center rounded-md px-4 py-3 text-sm font-bold text-gray-700 transition-opacity hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-70 dark:text-gray-200 dark:hover:bg-gray-800"
          >
            <span>{{ t('oauth_cancel') }}</span>
          </button>
        </form>

        <p
          class="text-[10px] text-gray-400 dark:text-gray-500 text-center font-medium leading-relaxed"
        >
          {{ t('oauth_footer') }}
        </p>
      </div>
    </UCard>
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
  const loading = ref(true)
  const processing = ref(false)
  const error = ref<string | null>(null)
  const app = ref<any>(null)

  const query = route.query as any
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

  const parsedScopes = computed(() => {
    const scopes = String(query.scope || 'profile:read')
      .split(/[\s,]+/)
      .filter(Boolean)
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

  async function fetchAppDetails() {
    if (!query.client_id) {
      error.value = t.value('oauth_missing_client')
      loading.value = false
      return
    }

    try {
      const data: any = await $fetch<any, string & {}>('/api/oauth/authorize-details', {
        params: { client_id: query.client_id }
      })
      app.value = data
    } catch (err: any) {
      error.value = serverError(err) || t.value('oauth_load_failed')
    } finally {
      loading.value = false
    }
  }

  onMounted(() => {
    fetchAppDetails()
  })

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
