<template>
  <div class="space-y-6">
    <header>
      <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
        {{ t('dev_header') }}
      </h1>
      <p class="text-sm text-muted">
        {{ t('dev_description') }}
      </p>
    </header>

    <UCard :ui="{ body: 'p-0 sm:p-0' }" class="overflow-hidden">
      <ul class="divide-y divide-default">
        <li v-for="link in developerLinks" :key="link.to">
          <UiListRow v-bind="link" />
        </li>
      </ul>
    </UCard>

    <!-- API Keys List -->
    <UCard :ui="profileSettingsCardUi">
      <template #header>
        <div class="flex flex-wrap items-center justify-between gap-3">
          <h2 class="text-base font-semibold text-highlighted">
            {{ t('dev_keys_header') }}
          </h2>
          <UButton
            color="primary"
            variant="solid"
            icon="i-ph-plus-bold"
            size="sm"
            :disabled="coachingStore.isCoachingMode"
            @click="
              () => {
                isCreateModalOpen = true
              }
            "
          >
            {{ t('dev_button_create_key') }}
          </UButton>
        </div>
      </template>

      <p v-if="coachingStore.isCoachingMode" class="text-sm text-warning">
        {{ t('dev_keys_coaching_mode') }}
      </p>

      <div v-else-if="loading" class="space-y-4">
        <USkeleton v-for="i in 3" :key="i" class="h-12 w-full" />
      </div>

      <div v-else-if="apiKeys.length === 0" class="py-8 text-center">
        <UIcon name="i-ph-key-bold" class="w-12 h-12 text-dimmed mx-auto mb-3" />
        <p class="text-sm text-muted">
          {{ t('dev_keys_empty') }}
        </p>
      </div>

      <ul v-else class="divide-y divide-default" data-testid="api-keys">
        <li v-for="key in apiKeys" :key="key.id" class="flex items-start gap-3 py-3 first:pt-0">
          <div class="min-w-0 flex-1">
            <p class="break-words text-sm font-semibold text-highlighted">{{ key.name }}</p>
            <dl class="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
              <div class="flex gap-1">
                <dt class="sr-only">{{ t('dev_keys_col_prefix') }}</dt>
                <dd>
                  <code class="bg-elevated px-1.5 py-0.5 rounded">{{ key.prefix }}...</code>
                </dd>
              </div>
              <div class="flex flex-wrap gap-1">
                <dt>{{ t('dev_keys_col_last_used') }}:</dt>
                <dd>
                  {{ key.lastUsedAt ? formatDate(key.lastUsedAt) : t('dev_keys_last_used_never') }}
                </dd>
              </div>
              <div class="flex flex-wrap gap-1">
                <dt>{{ t('dev_keys_col_created') }}:</dt>
                <dd>{{ formatDate(key.createdAt) }}</dd>
              </div>
            </dl>
          </div>
          <UButton
            v-if="!coachingStore.isCoachingMode"
            :aria-label="$t({ key: 'a11y_delete', ns: 'common' })"
            color="error"
            variant="ghost"
            icon="i-ph-trash-bold"
            size="sm"
            class="shrink-0"
            @click="
              () => {
                void confirmDelete(key)
              }
            "
          />
        </li>
      </ul>
    </UCard>

    <!-- Create Key Modal -->
    <UModal
      v-model:open="isCreateModalOpen"
      :title="t('dev_modal_create_title')"
      :description="t('dev_modal_create_desc')"
    >
      <template #body>
        <UFormField :label="t('dev_form_key_name')" :help="t('dev_help_key_name')">
          <UInput
            v-model="newKeyName"
            :placeholder="t('dev_form_key_placeholder')"
            @keyup.enter="createKey"
          />
        </UFormField>

        <div v-if="generatedKey" class="mt-6 p-4 bg-warning/5 rounded-lg">
          <div class="flex items-start gap-3">
            <UIcon name="i-ph-warning-bold" class="w-5 h-5 text-warning mt-0.5" />
            <div>
              <p class="text-xs font-semibold text-warning">
                {{ t('dev_modal_save_title') }}
              </p>
              <p class="text-xs text-warning mt-1">
                {{ t('dev_modal_save_desc') }}
              </p>
            </div>
          </div>
          <div class="mt-3 flex items-center gap-2">
            <UInput
              :aria-label="$t({ key: 'api_key', ns: 'a11y' })"
              readonly
              :value="generatedKey"
              class="flex-1 font-mono text-xs"
              :type="isKeyVisible ? 'text' : 'password'"
            >
              <template #trailing>
                <UButton
                  :aria-label="
                    isKeyVisible
                      ? $t({ key: 'a11y_hide', ns: 'common' })
                      : $t({ key: 'a11y_show', ns: 'common' })
                  "
                  color="neutral"
                  variant="ghost"
                  :icon="isKeyVisible ? 'i-ph-eye-slash-bold' : 'i-ph-eye-bold'"
                  size="xs"
                  @click="
                    () => {
                      isKeyVisible = !isKeyVisible
                    }
                  "
                />
              </template>
            </UInput>
            <UButton
              color="neutral"
              variant="outline"
              icon="i-ph-clipboard-bold"
              size="sm"
              @click="
                () => {
                  void copyKey()
                }
              "
            >
              {{ t('dev_copy') }}
            </UButton>
          </div>
        </div>
      </template>

      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton
            :label="
              generatedKey ? t('dev_button_done') : $t({ key: 'common_cancel', ns: 'common' })
            "
            color="neutral"
            variant="outline"
            @click="
              () => {
                void closeCreateModal()
              }
            "
          />
          <UButton
            v-if="!generatedKey"
            :label="t('dev_button_create_key')"
            color="primary"
            :loading="creating"
            @click="
              () => {
                void createKey()
              }
            "
          />
        </div>
      </template>
    </UModal>

    <!-- Delete Confirmation Modal -->
    <UModal
      v-model:open="isDeleteModalOpen"
      :title="t('dev_modal_revoke_title')"
      :description="t('dev_modal_revoke_desc')"
    >
      <template #footer>
        <UButton
          :label="$t({ key: 'common_cancel', ns: 'common' })"
          color="neutral"
          variant="outline"
          @click="
            () => {
              isDeleteModalOpen = false
            }
          "
        />
        <UButton
          :label="t('dev_button_revoke')"
          color="error"
          :loading="deleting"
          @click="
            () => {
              void deleteKey()
            }
          "
        />
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { profileSettingsCardUi } from '~/utils/mobile-surface-ui'

  const { t } = useTranslate('settings')
  const toast = useToast()
  const coachingStore = useCoachingStore()
  const { formatDate } = useFormat()

  const developerLinks = computed(() => [
    {
      icon: 'i-ph-megaphone-bold',
      title: t.value('dev_section_version_title'),
      description: t.value('dev_section_version_desc'),
      to: '/settings/release-notes'
    },
    {
      icon: 'i-ph-book-open-bold',
      title: t.value('dev_section_api_title'),
      description: t.value('dev_section_api_desc'),
      to: '/_docs/scalar',
      external: true
    },
    {
      icon: 'i-ph-plug-bold',
      title: t.value('dev_button_mcp_server'),
      description: t.value('dev_section_mcp_desc'),
      to: '/documentation/developers/mcp-server'
    },
    {
      icon: 'i-ph-bug-bold',
      title: t.value('dev_section_tickets_title'),
      description: t.value('dev_section_tickets_desc'),
      to: '/help-center'
    },
    {
      icon: 'i-ph-database-bold',
      title: t.value('dev_section_data_title'),
      description: t.value('dev_section_data_desc'),
      to: '/data'
    },
    {
      icon: 'i-ph-code-bold',
      title: t.value('dev_section_oauth_title'),
      description: t.value('dev_section_oauth_desc'),
      to: '/developer'
    }
  ])

  definePageMeta({
    middleware: 'auth'
  })

  useHead(
    computed(() => ({
      title: t.value('dev_meta_title'),
      meta: [{ name: 'description', content: t.value('dev_description') }]
    }))
  )

  const loading = usePageLoading('api-keys')
  const fetchPage = usePageFetch()
  const apiKeys = usePageState<any[]>('api-keys:apiKeys', () => [])
  const isCreateModalOpen = ref(false)
  const isDeleteModalOpen = ref(false)
  const isKeyVisible = ref(false)
  const newKeyName = ref('')
  const generatedKey = ref('')
  const keyToDelete = ref<any>(null)
  const creating = ref(false)
  const deleting = ref(false)

  async function fetchKeys() {
    loading.value = true
    try {
      apiKeys.value = await fetchPage('/api/settings/api-keys')
    } catch (error) {
      if (import.meta.server) throw error
      console.error('Failed to fetch keys:', error)
      toast.add({
        title: t.value('dev_toast_error_title'),
        description: t.value('dev_toast_load_failed'),
        color: 'error'
      })
    } finally {
      loading.value = false
    }
  }

  async function createKey() {
    if (!newKeyName.value) return

    creating.value = true
    try {
      const response: any = await $fetch<any, string & {}>('/api/settings/api-keys', {
        method: 'POST',
        body: { name: newKeyName.value }
      })
      generatedKey.value = response.key
      await fetchKeys()
      toast.add({
        title: t.value('dev_toast_create_success_title'),
        description: t.value('dev_toast_create_success_desc'),
        color: 'success'
      })
    } catch (error) {
      console.error('Failed to create key:', error)
      toast.add({
        title: t.value('dev_toast_error_title'),
        description: t.value('dev_toast_create_failed'),
        color: 'error'
      })
    } finally {
      creating.value = false
    }
  }

  function confirmDelete(key: any) {
    keyToDelete.value = key
    isDeleteModalOpen.value = true
  }

  async function deleteKey() {
    if (!keyToDelete.value) return

    deleting.value = true
    try {
      await $fetch<any, string & {}>(`/api/settings/api-keys/${keyToDelete.value.id}`, {
        method: 'DELETE'
      })
      await fetchKeys()
      isDeleteModalOpen.value = false
      toast.add({
        title: t.value('dev_toast_revoke_success_title'),
        description: t.value('dev_toast_revoke_success_desc'),
        color: 'success'
      })
    } catch (error) {
      console.error('Failed to delete key:', error)
      toast.add({
        title: t.value('dev_toast_error_title'),
        description: t.value('dev_toast_revoke_failed'),
        color: 'error'
      })
    } finally {
      deleting.value = false
    }
  }

  function copyKey() {
    navigator.clipboard.writeText(generatedKey.value)
    toast.add({
      title: t.value('dev_toast_copied_title'),
      description: t.value('dev_toast_copied_desc'),
      color: 'success'
    })
  }

  function closeCreateModal() {
    isCreateModalOpen.value = false
    generatedKey.value = ''
    newKeyName.value = ''
    isKeyVisible.value = false
  }

  if (!coachingStore.isCoachingMode) await usePageLoad('api-keys', fetchKeys)
</script>
