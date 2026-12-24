<template>
  <UDashboardPanel id="developer-detail">
    <template #header>
      <UDashboardNavbar :title="app?.name || t('loading')">
        <template #leading>
          <UButton
            :aria-label="$t({ key: 'a11y_back', ns: 'common' })"
            icon="i-heroicons-arrow-left"
            color="neutral"
            variant="ghost"
            @click="
              () => {
                void navigateTo('/developer')
              }
            "
          />
        </template>
        <template #right>
          <UButton
            :label="t('delete_app')"
            icon="i-heroicons-trash"
            color="error"
            variant="ghost"
            @click="
              () => {
                isDeleteModalOpen = true
              }
            "
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div v-if="pending" class="p-6 space-y-8">
        <USkeleton class="h-64 w-full" />
        <USkeleton class="h-64 w-full" />
      </div>

      <div v-else-if="app" class="p-4 sm:p-6 space-y-8 max-w-4xl mx-auto">
        <!-- App Info & Logo -->
        <UCard>
          <template #header>
            <h3 class="text-sm font-bold text-gray-900 dark:text-white uppercase tracking-widest">
              {{ t('details_heading') }}
            </h3>
          </template>

          <div class="flex flex-col md:flex-row gap-8">
            <div class="flex flex-col items-center gap-4">
              <UAvatar
                :src="app.logoUrl || undefined"
                :alt="app.name"
                size="3xl"
                icon="i-heroicons-cube"
              />
              <div class="text-center">
                <UButton
                  :label="t('change_logo')"
                  icon="i-heroicons-camera"
                  size="xs"
                  variant="outline"
                  @click="
                    () => {
                      void triggerLogoUpload()
                    }
                  "
                />
                <p class="text-[10px] text-gray-500 mt-2 max-w-[120px]">
                  {{ t('logo_hint') }}
                </p>
              </div>
              <input
                ref="logoInput"
                type="file"
                class="hidden"
                accept="image/png,image/jpeg,image/gif,image/bmp,image/tiff"
                @change="onLogoFileChange"
              />
            </div>

            <UForm
              :schema="updateAppSchema"
              :state="updateForm"
              class="flex-1 space-y-4"
              @submit="onUpdateSubmit"
            >
              <UFormField :label="t('name')" name="name" required>
                <UInput v-model="updateForm.name" class="w-full" />
              </UFormField>

              <UFormField
                :label="t('source_name')"
                name="sourceName"
                :help="t('source_name_help_used')"
              >
                <UInput v-model="updateForm.sourceName" class="w-full" placeholder="RunGap" />
              </UFormField>

              <UFormField :label="t('description')" name="description">
                <UTextarea v-model="updateForm.description" class="w-full" />
              </UFormField>

              <UFormField :label="t('homepage')" name="homepageUrl">
                <UInput v-model="updateForm.homepageUrl" class="w-full" />
              </UFormField>

              <UFormField
                :label="t('visibility')"
                name="isPublic"
                :help="isAdmin ? t('visibility_admin_help') : t('visibility_locked_help')"
              >
                <div
                  class="flex items-center justify-between gap-4 rounded-xl border border-gray-200 dark:border-gray-800 px-4 py-3"
                >
                  <div>
                    <p class="text-sm font-medium text-gray-900 dark:text-white">
                      {{ t('show_publicly') }}
                    </p>
                    <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">
                      <template v-if="isAdmin">
                        {{ t('show_publicly_admin') }}
                      </template>
                      <template v-else>
                        {{ t('show_publicly_locked') }}
                      </template>
                    </p>
                  </div>
                  <USwitch v-model="updateForm.isPublic" :disabled="!isAdmin" />
                </div>
              </UFormField>

              <div class="flex justify-end">
                <UButton
                  type="submit"
                  :label="t('save_changes')"
                  color="primary"
                  :loading="updating"
                />
              </div>
            </UForm>
          </div>
        </UCard>

        <!-- OAuth Credentials -->
        <UCard>
          <template #header>
            <h3 class="text-sm font-bold text-gray-900 dark:text-white uppercase tracking-widest">
              {{ t('credentials_heading') }}
            </h3>
          </template>

          <div class="space-y-6">
            <UFormField :label="t('client_id_label')" :help="t('client_id_help')">
              <UInput
                :model-value="app.clientId"
                readonly
                icon="i-heroicons-clipboard"
                class="w-full font-mono"
                @click="
                  () => {
                    void copyToClipboard(app.clientId, t('client_id_label'))
                  }
                "
              />
            </UFormField>

            <UFormField :label="t('client_secret_label')" :help="t('client_secret_help')">
              <div class="flex items-center gap-2">
                <UInput
                  :model-value="generatedSecret || '••••••••••••••••••••••••••••••••'"
                  readonly
                  :type="generatedSecret ? 'text' : 'password'"
                  class="flex-1 font-mono"
                />
                <UButton
                  v-if="generatedSecret"
                  :aria-label="$t({ key: 'a11y_copy', ns: 'common' })"
                  icon="i-heroicons-clipboard"
                  color="neutral"
                  variant="ghost"
                  @click="
                    () => {
                      void copyToClipboard(generatedSecret, t('client_secret_label'))
                    }
                  "
                />
                <UButton
                  :label="t('regenerate')"
                  icon="i-heroicons-arrow-path"
                  color="warning"
                  variant="outline"
                  @click="
                    () => {
                      isRegenerateModalOpen = true
                    }
                  "
                />
              </div>
              <div
                v-if="generatedSecret"
                class="mt-2 text-xs font-bold text-yellow-600 dark:text-yellow-400"
              >
                {{ t('copy_now') }}
              </div>
            </UFormField>

            <UFormField :label="t('redirect_uris')" :help="t('redirect_help_callback')">
              <UTextarea
                v-model="redirectUrisString"
                placeholder="https://example.com/callback"
                class="w-full"
              />
              <div class="flex justify-end mt-2">
                <UButton
                  :label="t('update_redirects')"
                  size="xs"
                  variant="soft"
                  :loading="updating"
                  @click="
                    () => {
                      void onUpdateSubmit()
                    }
                  "
                />
              </div>
            </UFormField>
          </div>
        </UCard>

        <!-- App Stats -->
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-6">
          <UCard>
            <div class="flex items-center gap-4">
              <div class="p-3 bg-primary-50 dark:bg-primary-900/20 rounded-xl">
                <UIcon name="i-heroicons-users" class="w-6 h-6 text-primary" />
              </div>
              <div>
                <p class="text-xs text-gray-500 uppercase font-bold tracking-widest">
                  {{ t('authorized_users') }}
                </p>
                <p class="text-2xl font-bold">{{ app._count?.consents || 0 }}</p>
              </div>
            </div>
          </UCard>

          <UCard>
            <div class="flex items-center gap-4">
              <div class="p-3 bg-neutral-100 dark:bg-neutral-800 rounded-xl">
                <UIcon name="i-heroicons-key" class="w-6 h-6 text-neutral-500" />
              </div>
              <div>
                <p class="text-xs text-gray-500 uppercase font-bold tracking-widest">
                  {{ t('active_tokens') }}
                </p>
                <p class="text-2xl font-bold">{{ app._count?.tokens || 0 }}</p>
              </div>
            </div>
          </UCard>
        </div>

        <!-- Incoming Webhook -->
        <UCard>
          <template #header>
            <h3 class="text-sm font-bold text-gray-900 dark:text-white uppercase tracking-widest">
              {{ t('webhook_heading') }}
            </h3>
          </template>

          <div class="space-y-6">
            <p class="text-sm text-gray-600 dark:text-gray-400 font-medium">
              {{ t('webhook_intro') }}
            </p>

            <UFormField :label="t('webhook_url')" :help="t('webhook_url_help')">
              <UInput
                :model-value="webhookUrl"
                readonly
                icon="i-heroicons-link"
                class="w-full font-mono"
                @click="
                  () => {
                    void copyToClipboard(webhookUrl, t('webhook_url'))
                  }
                "
              />
            </UFormField>

            <UFormField :label="t('webhook_secret')" :help="t('webhook_secret_help')">
              <div class="flex items-center gap-2">
                <UInput
                  :model-value="
                    generatedWebhookSecret ||
                    (app.hasWebhookSecret ? '••••••••••••••••••••••••••••••••' : '')
                  "
                  :placeholder="t('no_secret_yet')"
                  readonly
                  :type="generatedWebhookSecret ? 'text' : 'password'"
                  class="flex-1 font-mono"
                />
                <UButton
                  v-if="generatedWebhookSecret"
                  :aria-label="$t({ key: 'a11y_copy', ns: 'common' })"
                  icon="i-heroicons-clipboard"
                  color="neutral"
                  variant="ghost"
                  @click="
                    () => {
                      void copyToClipboard(generatedWebhookSecret, t('webhook_secret'))
                    }
                  "
                />
                <UButton
                  :label="app.hasWebhookSecret ? t('regenerate') : t('generate_secret')"
                  :icon="app.hasWebhookSecret ? 'i-heroicons-arrow-path' : 'i-heroicons-plus'"
                  color="neutral"
                  variant="outline"
                  @click="
                    () => {
                      isRegenerateWebhookModalOpen = true
                    }
                  "
                />
              </div>
              <div
                v-if="generatedWebhookSecret"
                class="mt-2 text-xs font-bold text-yellow-600 dark:text-yellow-400"
              >
                {{ t('copy_now') }}
              </div>
            </UFormField>

            <div class="flex justify-end pt-4">
              <UButton
                :label="t('view_logs')"
                icon="i-heroicons-list-bullet"
                color="primary"
                variant="soft"
                @click="
                  () => {
                    isLogsModalOpen = true
                  }
                "
              />
            </div>
          </div>
        </UCard>
      </div>
    </template>
  </UDashboardPanel>

  <!-- Webhook Logs Modal -->
  <UModal
    v-model:open="isLogsModalOpen"
    :title="t('logs_title')"
    :ui="{ content: 'sm:max-w-4xl' }"
    :description="t('logs_desc')"
  >
    <template #body>
      <div class="space-y-4">
        <div v-if="loadingLogs" class="flex justify-center py-12">
          <UIcon name="i-heroicons-arrow-path" class="w-8 h-8 animate-spin text-primary" />
        </div>
        <div v-else-if="!logs?.length" class="text-center py-12 text-gray-500">
          {{ t('logs_empty') }}
        </div>
        <div v-else class="overflow-x-auto">
          <table class="min-w-full divide-y divide-gray-200 dark:divide-gray-800">
            <thead>
              <tr class="text-left text-[10px] uppercase font-bold text-gray-500 tracking-widest">
                <th class="pb-2 px-2">{{ t('col_time') }}</th>
                <th class="pb-2 px-2">{{ t('col_status') }}</th>
                <th class="pb-2 px-2">{{ t('col_secret') }}</th>
                <th class="pb-2 px-2 text-right">{{ t('col_action') }}</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-200 dark:divide-gray-800">
              <template v-for="log in logs" :key="log.id">
                <tr class="text-sm">
                  <td class="py-3 px-2 whitespace-nowrap text-gray-500 font-medium">
                    {{ new Date(log.createdAt).toLocaleString() }}
                  </td>
                  <td class="py-3 px-2">
                    <UBadge
                      :color="log.status === 'PROCESSED' ? 'success' : 'error'"
                      variant="subtle"
                      size="xs"
                    >
                      {{ log.status }}
                    </UBadge>
                  </td>
                  <td class="py-3 px-2">
                    <UBadge
                      :color="log.secretStatus === 'SECRET_MATCHED' ? 'success' : 'warning'"
                      variant="soft"
                      size="xs"
                      class="font-mono"
                    >
                      {{ log.secretStatus || 'NONE' }}
                    </UBadge>
                  </td>
                  <td class="py-3 px-2 text-right">
                    <UButton
                      :label="t('inspect')"
                      variant="ghost"
                      size="xs"
                      @click="
                        () => {
                          selectedLog = selectedLog?.id === log.id ? null : log
                        }
                      "
                    />
                  </td>
                </tr>
                <tr v-if="selectedLog?.id === log.id">
                  <td colspan="4" class="p-4 bg-gray-50 dark:bg-gray-900/50 rounded-lg">
                    <div class="space-y-4">
                      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div class="space-y-1">
                          <p class="text-[10px] font-bold text-gray-500 uppercase">
                            {{ t('headers') }}
                          </p>
                          <div
                            class="p-2 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded overflow-auto max-h-48"
                          >
                            <pre class="text-[10px] font-mono">{{
                              JSON.stringify(log.headers, null, 2)
                            }}</pre>
                          </div>
                        </div>
                        <div class="space-y-1">
                          <p class="text-[10px] font-bold text-gray-500 uppercase">
                            {{ t('query') }}
                          </p>
                          <div
                            class="p-2 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded overflow-auto max-h-48"
                          >
                            <pre class="text-[10px] font-mono">{{
                              JSON.stringify(log.query, null, 2)
                            }}</pre>
                          </div>
                        </div>
                      </div>
                      <div class="space-y-1">
                        <p class="text-[10px] font-bold text-gray-500 uppercase">
                          {{ t('payload') }}
                        </p>
                        <div
                          class="p-4 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded overflow-auto max-h-96"
                        >
                          <VueJsonPretty
                            :data="log.payload"
                            :deep="2"
                            show-length
                            show-line
                            class="text-xs"
                          />
                        </div>
                      </div>
                    </div>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex justify-between items-center w-full">
        <p class="text-[10px] text-gray-500">{{ t('showing_last') }}</p>
        <UButton
          :label="t('close')"
          color="neutral"
          variant="ghost"
          @click="
            () => {
              isLogsModalOpen = false
            }
          "
        />
      </div>
    </template>
  </UModal>

  <!-- Regenerate Secret Modal -->
  <UModal
    v-model:open="isRegenerateModalOpen"
    :title="t('regen_client_title')"
    :description="t('regen_client_desc')"
  >
    <template #body>
      <p class="text-sm text-gray-600 dark:text-gray-400 font-medium">
        {{ t('regen_client_question') }}
        <strong class="text-red-500">{{ t('old_secret_stops') }}</strong>
        {{ t('update_with_new_secret') }}
      </p>
    </template>
    <template #footer>
      <div class="flex justify-end gap-3">
        <UButton
          :label="t('cancel')"
          color="neutral"
          variant="ghost"
          @click="
            () => {
              isRegenerateModalOpen = false
            }
          "
        />
        <UButton
          :label="t('regenerate')"
          color="warning"
          :loading="regenerating"
          @click="
            () => {
              void onRegenerateSecret()
            }
          "
        />
      </div>
    </template>
  </UModal>

  <!-- Regenerate Webhook Secret Modal -->
  <UModal
    v-model:open="isRegenerateWebhookModalOpen"
    :title="app?.hasWebhookSecret ? t('regen_webhook_title') : t('generate_webhook_title')"
    :description="t('webhook_confirm_desc')"
  >
    <template #body>
      <p class="text-sm text-gray-600 dark:text-gray-400 font-medium">
        {{ app?.hasWebhookSecret ? t('regen_webhook_question') : t('generate_webhook_question') }}
        <span v-if="app?.hasWebhookSecret" class="text-red-500 font-bold">{{
          t('old_secret_stops')
        }}</span>
      </p>
    </template>
    <template #footer>
      <div class="flex justify-end gap-3">
        <UButton
          :label="t('cancel')"
          color="neutral"
          variant="ghost"
          @click="
            () => {
              isRegenerateWebhookModalOpen = false
            }
          "
        />
        <UButton
          :label="app?.hasWebhookSecret ? t('regenerate') : t('generate')"
          color="warning"
          :loading="regeneratingWebhook"
          @click="
            () => {
              void onRegenerateWebhookSecret()
            }
          "
        />
      </div>
    </template>
  </UModal>

  <!-- Delete Modal -->
  <UModal
    v-model:open="isDeleteModalOpen"
    :title="t('delete_title')"
    :description="t('delete_desc')"
  >
    <template #body>
      <p class="text-sm text-gray-600 dark:text-gray-400 font-medium">
        {{ deleteQuestion[0] }}<strong>{{ app?.name }}</strong
        >{{ deleteQuestion[1] }}
      </p>
    </template>
    <template #footer>
      <div class="flex justify-end gap-3">
        <UButton
          :label="t('cancel')"
          color="neutral"
          variant="ghost"
          @click="
            () => {
              isDeleteModalOpen = false
            }
          "
        />
        <UButton
          :label="t('delete_permanently')"
          color="error"
          :loading="deleting"
          @click="
            () => {
              void onDeleteApp()
            }
          "
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { z } from 'zod'
  import VueJsonPretty from 'vue-json-pretty'
  import { useTranslate } from '@tolgee/vue'
  import 'vue-json-pretty/lib/styles.css'

  definePageMeta({
    middleware: 'auth'
  })

  const { t } = useTranslate('developer')
  const route = useRoute()
  const toast = useToast()
  const runtimeConfig = useRuntimeConfig()
  const appId = route.params.id as string
  const { data: authData } = useAuth()
  const isAdmin = computed(() => Boolean((authData.value?.user as any)?.isAdmin))

  const webhookUrl = computed(() => {
    const base = runtimeConfig.public.siteUrl || (import.meta.client ? window.location.origin : '')
    const origin = String(base).replace(/\/$/, '')
    return `${origin}/api/webhooks/oauth/${app.value?.clientId || appId}`
  })

  const {
    data: app,
    pending,
    refresh
  } = (await (useFetch as any)(`/api/developer/apps/${appId}`)) as any

  useHead({
    title: computed(() =>
      app.value ? t.value('meta_title_app', { name: app.value.name }) : t.value('portal_title')
    ),
    meta: [
      {
        name: 'description',
        content: computed(() => t.value('meta_detail_description'))
      }
    ]
  })

  const updating = ref(false)
  const regenerating = ref(false)
  const regeneratingWebhook = ref(false)
  const deleting = ref(false)
  const isRegenerateModalOpen = ref(false)
  const isRegenerateWebhookModalOpen = ref(false)
  const isDeleteModalOpen = ref(false)
  const isLogsModalOpen = ref(false)
  const generatedSecret = ref('')
  const generatedWebhookSecret = ref('')

  const logs = ref<any[]>([])
  const loadingLogs = ref(false)
  const selectedLog = ref<any>(null)

  const logoInput = ref<HTMLInputElement | null>(null)

  // Split around the app name so it can stay bold in any word order
  const deleteQuestion = computed(() =>
    t
      .value('delete_question', { name: '\u0000', count: app.value?._count?.consents ?? 0 })
      .split('\u0000')
  )

  const updateAppSchema = z.object({
    name: z.string().min(3).max(50),
    sourceName: z.string().min(1).max(30).optional().or(z.literal('')),
    description: z.string().max(500).optional(),
    homepageUrl: z.string().url().optional().or(z.literal('')),
    redirectUris: z.array(z.string().url()).min(1).max(10),
    isPublic: z.boolean()
  })

  const updateForm = reactive({
    name: '',
    sourceName: '',
    description: '',
    homepageUrl: '',
    redirectUris: [] as string[],
    isPublic: false
  })

  const redirectUrisString = ref('')

  watch(
    app,
    (val) => {
      if (val) {
        updateForm.name = val.name
        updateForm.sourceName = val.sourceName || ''
        updateForm.description = val.description || ''
        updateForm.homepageUrl = val.homepageUrl || ''
        updateForm.redirectUris = val.redirectUris || []
        updateForm.isPublic = Boolean(val.isPublic)
        redirectUrisString.value = (val.redirectUris || []).join('\n')
      }
    },
    { immediate: true }
  )

  watch(redirectUrisString, (val) => {
    updateForm.redirectUris = val
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s !== '')
  })

  watch(isLogsModalOpen, (val) => {
    if (val) {
      fetchLogs()
    }
  })

  async function fetchLogs() {
    loadingLogs.value = true
    try {
      logs.value = await ($fetch as any)(`/api/developer/apps/${appId}/webhook-logs`)
    } catch (error: any) {
      toast.add({
        title: t.value('error'),
        description: error.data?.message || t.value('fetch_logs_failed'),
        color: 'error'
      })
    } finally {
      loadingLogs.value = false
    }
  }

  async function onUpdateSubmit() {
    updating.value = true
    try {
      const body = {
        ...updateForm,
        ...(isAdmin.value ? {} : { isPublic: undefined })
      }

      await $fetch<any, string & {}>(`/api/developer/apps/${appId}`, {
        method: 'PATCH',
        body
      })
      toast.add({ title: t.value('success'), description: t.value('updated'), color: 'success' })
      refresh()
    } catch (error: any) {
      toast.add({
        title: t.value('error'),
        description: error.data?.message || t.value('update_failed'),
        color: 'error'
      })
    } finally {
      updating.value = false
    }
  }

  async function onRegenerateSecret() {
    regenerating.value = true
    try {
      const data: any = await $fetch<any, string & {}>(`/api/developer/apps/${appId}/secret`, {
        method: 'POST'
      })
      generatedSecret.value = data.clientSecret
      isRegenerateModalOpen.value = false
      toast.add({
        title: t.value('success'),
        description: t.value('secret_generated'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('error'),
        description: error.data?.message || t.value('secret_failed'),
        color: 'error'
      })
    } finally {
      regenerating.value = false
    }
  }

  async function onRegenerateWebhookSecret() {
    regeneratingWebhook.value = true
    try {
      const data: any = await $fetch<any, string & {}>(
        `/api/developer/apps/${appId}/webhook-secret`,
        {
          method: 'POST'
        }
      )
      generatedWebhookSecret.value = data.webhookSecret
      isRegenerateWebhookModalOpen.value = false
      toast.add({
        title: t.value('success'),
        description: t.value('webhook_generated'),
        color: 'success'
      })
      refresh()
    } catch (error: any) {
      toast.add({
        title: t.value('error'),
        description: error.data?.message || t.value('webhook_failed'),
        color: 'error'
      })
    } finally {
      regeneratingWebhook.value = false
    }
  }

  async function onDeleteApp() {
    deleting.value = true
    try {
      await $fetch<any, string & {}>(`/api/developer/apps/${appId}`, {
        method: 'DELETE'
      })
      toast.add({ title: t.value('success'), description: t.value('deleted'), color: 'success' })
      navigateTo('/developer')
    } catch (error: any) {
      toast.add({
        title: t.value('error'),
        description: error.data?.message || t.value('delete_failed'),
        color: 'error'
      })
    } finally {
      deleting.value = false
    }
  }

  function triggerLogoUpload() {
    logoInput.value?.click()
  }

  async function onLogoFileChange(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0]
    if (!file) return

    const formData = new FormData()
    formData.append('logo', file)

    try {
      toast.add({
        title: t.value('uploading'),
        description: t.value('uploading_desc'),
        color: 'neutral'
      })
      await $fetch<any, string & {}>(`/api/developer/apps/${appId}/logo`, {
        method: 'POST',
        body: formData
      })
      toast.add({
        title: t.value('success'),
        description: t.value('logo_updated'),
        color: 'success'
      })
      refresh()
    } catch (error: any) {
      toast.add({
        title: t.value('error'),
        description: error.data?.message || t.value('logo_failed'),
        color: 'error'
      })
    }
  }

  function copyToClipboard(text: string, label: string) {
    if (!text) return
    navigator.clipboard.writeText(text)
    toast.add({
      title: t.value('copied'),
      description: t.value('copied_desc', { label }),
      color: 'success'
    })
  }
</script>
