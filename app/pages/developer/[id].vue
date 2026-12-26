<template>
  <UDashboardPanel id="developer-detail">
    <template #header>
      <UDashboardNavbar :title="app?.name || t('loading')">
        <template #leading>
          <UiBackButton to="/developer" icon-only />
        </template>
        <template #right>
          <UButton
            :label="t('delete_app')"
            icon="i-ph-trash-bold"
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
      <UiPageSkeleton v-if="pending" class="mx-auto w-full max-w-4xl" />

      <div v-else-if="app" class="mx-auto w-full max-w-4xl space-y-4 sm:space-y-6">
        <!-- App Info & Logo -->
        <UCard>
          <template #header>
            <h2 class="text-base font-semibold text-highlighted">
              {{ t('details_heading') }}
            </h2>
          </template>

          <div class="space-y-6">
            <div class="flex items-center gap-4">
              <UAvatar
                :src="app.logoUrl || undefined"
                :alt="app.name"
                size="3xl"
                icon="i-ph-package-bold"
              />
              <div class="min-w-0">
                <UButton
                  color="neutral"
                  :label="t('change_logo')"
                  icon="i-ph-camera-bold"
                  size="xs"
                  variant="outline"
                  @click="
                    () => {
                      void triggerLogoUpload()
                    }
                  "
                />
                <p class="text-2xs text-muted mt-2">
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
              class="space-y-4"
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

              <UFormField :label="t('visibility')" name="isPublic">
                <div class="flex items-center justify-between gap-4">
                  <div>
                    <p class="text-sm font-medium text-highlighted">
                      {{ t('show_publicly') }}
                    </p>
                    <p class="text-xs text-muted mt-1">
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
            <h2 class="text-base font-semibold text-highlighted">
              {{ t('credentials_heading') }}
            </h2>
          </template>

          <div class="space-y-6">
            <UFormField :label="t('client_id_label')" :help="t('client_id_help')">
              <UInput
                :model-value="app.clientId"
                readonly
                icon="i-ph-clipboard-bold"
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
                  icon="i-ph-clipboard-bold"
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
                  icon="i-ph-arrows-clockwise-bold"
                  color="neutral"
                  variant="outline"
                  @click="
                    () => {
                      isRegenerateModalOpen = true
                    }
                  "
                />
              </div>
              <div v-if="generatedSecret" class="mt-2 text-xs font-semibold text-warning">
                {{ t('copy_now') }}
              </div>
            </UFormField>

            <UFormField
              :label="t('redirect_uris')"
              :help="t('redirect_help_callback')"
              :error="redirectError"
            >
              <UTextarea
                v-model="redirectUrisString"
                placeholder="https://example.com/callback"
                class="w-full"
              />
              <div class="flex justify-end mt-2">
                <UButton
                  color="neutral"
                  :label="t('update_redirects')"
                  size="xs"
                  variant="outline"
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
              <UIcon name="i-ph-users-bold" class="size-5 shrink-0 text-muted" />
              <div>
                <p class="text-xs text-muted font-medium">
                  {{ t('authorized_users') }}
                </p>
                <p class="text-2xl font-semibold">{{ app._count?.consents || 0 }}</p>
              </div>
            </div>
          </UCard>

          <UCard>
            <div class="flex items-center gap-4">
              <div>
                <UIcon name="i-ph-key-bold" class="w-6 h-6 text-muted" />
              </div>
              <div>
                <p class="text-xs text-muted font-medium">
                  {{ t('active_tokens') }}
                </p>
                <p class="text-2xl font-semibold">{{ app._count?.tokens || 0 }}</p>
              </div>
            </div>
          </UCard>
        </div>

        <!-- Incoming Webhook -->
        <UCard>
          <template #header>
            <h2 class="text-base font-semibold text-highlighted">
              {{ t('webhook_heading') }}
            </h2>
          </template>

          <div class="space-y-6">
            <p class="text-sm text-toned">
              {{ t('webhook_intro') }}
            </p>

            <UFormField :label="t('webhook_url')" :help="t('webhook_url_help')">
              <UInput
                :model-value="webhookUrl"
                readonly
                icon="i-ph-link-bold"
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
                  icon="i-ph-clipboard-bold"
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
                  :icon="app.hasWebhookSecret ? 'i-ph-arrows-clockwise-bold' : 'i-ph-plus-bold'"
                  color="neutral"
                  variant="outline"
                  @click="
                    () => {
                      isRegenerateWebhookModalOpen = true
                    }
                  "
                />
              </div>
              <div v-if="generatedWebhookSecret" class="mt-2 text-xs font-semibold text-warning">
                {{ t('copy_now') }}
              </div>
            </UFormField>

            <div class="flex justify-end pt-4">
              <UButton
                :label="t('view_logs')"
                icon="i-ph-list-bullets-bold"
                color="neutral"
                variant="outline"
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
          <UIcon name="i-ph-circle-notch-bold" class="w-8 h-8 animate-spin text-primary" />
        </div>
        <div v-else-if="!logs?.length" class="text-center py-12 text-muted">
          {{ t('logs_empty') }}
        </div>
        <div v-else class="overflow-x-auto">
          <table class="min-w-full divide-y divide-default">
            <thead>
              <tr class="text-left text-xs font-medium text-muted">
                <th class="pb-2 px-2">{{ t('col_time') }}</th>
                <th class="pb-2 px-2">{{ t('col_status') }}</th>
                <th class="pb-2 px-2">{{ t('col_secret') }}</th>
                <th class="pb-2 px-2 text-right">{{ t('col_action') }}</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-default">
              <template v-for="log in logs" :key="log.id">
                <tr class="text-sm">
                  <td class="py-3 px-2 whitespace-nowrap text-muted font-medium">
                    {{ formatDateTime(log.createdAt) }}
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
                  <td colspan="4" class="p-4 bg-muted rounded-lg">
                    <div class="space-y-4">
                      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div class="space-y-1">
                          <p class="text-xs font-medium text-muted">
                            {{ t('headers') }}
                          </p>
                          <div
                            class="p-2 bg-default border border-default rounded overflow-auto max-h-48"
                          >
                            <pre class="text-2xs font-mono">{{
                              JSON.stringify(log.headers, null, 2)
                            }}</pre>
                          </div>
                        </div>
                        <div class="space-y-1">
                          <p class="text-xs font-medium text-muted">
                            {{ t('query') }}
                          </p>
                          <div
                            class="p-2 bg-default border border-default rounded overflow-auto max-h-48"
                          >
                            <pre class="text-2xs font-mono">{{
                              JSON.stringify(log.query, null, 2)
                            }}</pre>
                          </div>
                        </div>
                      </div>
                      <div class="space-y-1">
                        <p class="text-xs font-medium text-muted">
                          {{ t('payload') }}
                        </p>
                        <div
                          class="p-4 bg-default border border-default rounded overflow-auto max-h-96"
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
        <p class="text-2xs text-muted">{{ t('showing_last') }}</p>
        <UButton
          :label="t('close')"
          color="neutral"
          variant="outline"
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
      <p class="text-sm text-toned font-medium">
        {{ t('regen_client_question') }}
        <strong class="text-error">{{ t('old_secret_stops') }}</strong>
        {{ t('update_with_new_secret') }}
      </p>
    </template>
    <template #footer>
      <div class="flex justify-end gap-3">
        <UButton
          :label="t('cancel')"
          color="neutral"
          variant="outline"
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
      <p class="text-sm text-toned font-medium">
        {{ app?.hasWebhookSecret ? t('regen_webhook_question') : t('generate_webhook_question') }}
        <span v-if="app?.hasWebhookSecret" class="text-error font-semibold">{{
          t('old_secret_stops')
        }}</span>
      </p>
    </template>
    <template #footer>
      <div class="flex justify-end gap-3">
        <UButton
          :label="t('cancel')"
          color="neutral"
          variant="outline"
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
      <p class="text-sm text-toned font-medium">
        {{ deleteQuestion[0] }}<strong>{{ app?.name }}</strong
        >{{ deleteQuestion[1] }}
      </p>
    </template>
    <template #footer>
      <div class="flex justify-end gap-3">
        <UButton
          :label="t('cancel')"
          color="neutral"
          variant="outline"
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
  import { isSafeLinkUrl } from '../../../shared/safe-url'
  import VueJsonPretty from 'vue-json-pretty'
  import { useTranslate } from '@tolgee/vue'
  import 'vue-json-pretty/lib/styles.css'

  const { serverError } = useServerMessage()

  definePageMeta({
    middleware: 'auth'
  })

  const { t } = useTranslate('developer')
  const { formatDateTime } = useFormat()
  const route = useRoute()
  const toast = useToast()
  const runtimeConfig = useRuntimeConfig()
  const appId = computed(() => String(route.params.id || ''))
  const { data: authData } = useAuth()
  const isAdmin = computed(() => Boolean((authData.value?.user as any)?.isAdmin))

  const webhookUrl = computed(() => {
    const base = runtimeConfig.public.siteUrl || (import.meta.client ? window.location.origin : '')
    const origin = String(base).replace(/\/$/, '')
    return `${origin}/api/webhooks/oauth/${app.value?.clientId || appId.value}`
  })

  const {
    data: app,
    pending,
    refresh
  } = (await (useFetch as any)(() => `/api/developer/apps/${appId.value}`, {
    key: () => `developer-app-${appId.value}`
  })) as any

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
    homepageUrl: z
      .string()
      .refine((v) => !v.trim() || v === (app.value?.homepageUrl || '') || isSafeLinkUrl(v), {
        error: () => t.value('homepage_invalid')
      })
      .optional()
      .or(z.literal('')),
    redirectUris: z
      .array(z.string().url({ error: () => t.value('redirect_invalid') }))
      .min(1, { error: () => t.value('redirect_count') })
      .max(10, { error: () => t.value('redirect_count') }),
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
      logs.value = await ($fetch as any)(`/api/developer/apps/${appId.value}/webhook-logs`)
    } catch (error: any) {
      toast.add({
        title: t.value('error'),
        description: serverError(error) || t.value('fetch_logs_failed'),
        color: 'error'
      })
    } finally {
      loadingLogs.value = false
    }
  }

  // The addresses stand outside the form above, so they are checked and reported here.
  const redirectError = ref<string>()
  watch(redirectUrisString, () => (redirectError.value = undefined))

  async function onUpdateSubmit() {
    const addresses = updateAppSchema.shape.redirectUris.safeParse(updateForm.redirectUris)
    redirectError.value = addresses.error?.issues[0]?.message
    if (redirectError.value) return

    updating.value = true
    try {
      const body = {
        ...updateForm,
        ...(isAdmin.value ? {} : { isPublic: undefined })
      }

      await $fetch<any, string & {}>(`/api/developer/apps/${appId.value}`, {
        method: 'PATCH',
        body
      })
      toast.add({ title: t.value('success'), description: t.value('updated'), color: 'success' })
      refresh()
    } catch (error: any) {
      toast.add({
        title: t.value('error'),
        description: serverError(error) || t.value('update_failed'),
        color: 'error'
      })
    } finally {
      updating.value = false
    }
  }

  async function onRegenerateSecret() {
    regenerating.value = true
    try {
      const data: any = await $fetch<any, string & {}>(
        `/api/developer/apps/${appId.value}/secret`,
        {
          method: 'POST'
        }
      )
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
        description: serverError(error) || t.value('secret_failed'),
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
        `/api/developer/apps/${appId.value}/webhook-secret`,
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
        description: serverError(error) || t.value('webhook_failed'),
        color: 'error'
      })
    } finally {
      regeneratingWebhook.value = false
    }
  }

  async function onDeleteApp() {
    deleting.value = true
    try {
      await $fetch<any, string & {}>(`/api/developer/apps/${appId.value}`, {
        method: 'DELETE'
      })
      toast.add({ title: t.value('success'), description: t.value('deleted'), color: 'success' })
      navigateTo('/developer')
    } catch (error: any) {
      toast.add({
        title: t.value('error'),
        description: serverError(error) || t.value('delete_failed'),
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
      await $fetch<any, string & {}>(`/api/developer/apps/${appId.value}/logo`, {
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
        description: serverError(error) || t.value('logo_failed'),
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
