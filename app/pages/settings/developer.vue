<template>
  <div class="space-y-6">
    <header class="px-1 sm:px-0">
      <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
        {{ t('dev_header') }}
      </h1>
      <p class="text-sm text-muted">
        {{ t('dev_description') }}
      </p>
    </header>

    <!-- Version History Link -->
    <UCard :ui="profileSettingsCardUi">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div class="flex items-start gap-3">
          <div class="shrink-0">
            <UIcon name="i-ph-list-bullets-bold" class="w-6 h-6 text-toned" />
          </div>
          <div class="min-w-0">
            <h2 class="text-base font-semibold text-highlighted">
              {{ t('dev_section_version_title') }}
            </h2>
            <p class="text-xs text-muted mt-1">
              {{ t('dev_section_version_desc') }}
            </p>
          </div>
        </div>
        <div class="flex flex-wrap gap-2">
          <UButton
            to="/settings/release-notes"
            color="neutral"
            variant="outline"
            icon="i-ph-megaphone-bold"
            size="sm"
            class="self-start font-semibold shrink-0 sm:self-auto"
          >
            {{ t('dev_button_release_notes') }}
          </UButton>
        </div>
      </div>
    </UCard>

    <!-- Documentation Link -->
    <UCard :ui="profileSettingsCardUi">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div class="flex items-start gap-3">
          <UIcon name="i-ph-book-open-bold" class="size-5 shrink-0 text-muted" />
          <div class="min-w-0">
            <h2 class="text-base font-semibold text-highlighted">
              {{ t('dev_section_api_title') }}
            </h2>
            <p class="text-xs text-muted mt-1">
              {{ t('dev_section_api_desc') }}
            </p>
          </div>
        </div>
        <div class="flex flex-wrap gap-2">
          <UButton
            to="/_docs/scalar"
            target="_blank"
            color="neutral"
            variant="outline"
            icon="i-ph-arrow-square-out-bold"
            size="sm"
            class="self-start font-semibold shrink-0 sm:self-auto"
          >
            {{ t('dev_button_view_docs') }}
          </UButton>
          <UButton
            to="/documentation/developers/mcp-server"
            color="neutral"
            variant="outline"
            icon="i-ph-plug-bold"
            size="sm"
            class="self-start font-semibold shrink-0 sm:self-auto"
          >
            {{ t('dev_button_mcp_server') }}
          </UButton>
        </div>
      </div>
    </UCard>

    <!-- Bug Reports Link -->
    <UCard :ui="profileSettingsCardUi">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div class="flex items-start gap-3">
          <UIcon name="i-ph-bug-bold" class="size-5 shrink-0 text-muted" />
          <div class="min-w-0">
            <h2 class="text-base font-semibold text-highlighted">
              {{ t('dev_section_tickets_title') }}
            </h2>
            <p class="text-xs text-muted mt-1">
              {{ t('dev_section_tickets_desc') }}
            </p>
          </div>
        </div>
        <UButton
          to="/help-center"
          color="neutral"
          variant="outline"
          icon="i-ph-arrow-right-bold"
          size="sm"
          class="self-start font-semibold shrink-0 sm:self-auto"
        >
          {{ t('dev_button_get_help') }}
        </UButton>
      </div>
    </UCard>

    <!-- Browse Ingested Data Link -->
    <UCard :ui="profileSettingsCardUi">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div class="flex items-start gap-3">
          <UIcon name="i-ph-database-bold" class="size-5 shrink-0 text-muted" />
          <div class="min-w-0">
            <h2 class="text-base font-semibold text-highlighted">
              {{ t('dev_section_data_title') }}
            </h2>
            <p class="text-xs text-muted mt-1">
              {{ t('dev_section_data_desc') }}
            </p>
          </div>
        </div>
        <UButton
          to="/data"
          color="neutral"
          variant="outline"
          icon="i-ph-arrow-right-bold"
          size="sm"
          class="self-start font-semibold shrink-0 sm:self-auto"
        >
          {{ t('dev_button_view_data') }}
        </UButton>
      </div>
    </UCard>

    <!-- OAuth Developer Portal Link -->
    <UCard :ui="profileSettingsCardUi">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div class="flex items-start gap-3">
          <div class="shrink-0">
            <UIcon name="i-ph-code-bold" class="w-6 h-6 text-muted" />
          </div>
          <div class="min-w-0">
            <h2 class="text-base font-semibold text-highlighted">
              {{ t('dev_section_oauth_title') }}
            </h2>
            <p class="text-xs text-muted mt-1">
              {{ t('dev_section_oauth_desc') }}
            </p>
          </div>
        </div>
        <UButton
          to="/developer"
          color="neutral"
          variant="outline"
          icon="i-ph-arrow-right-bold"
          size="sm"
          class="self-start font-semibold shrink-0 sm:self-auto"
        >
          {{ t('dev_button_open_portal') }}
        </UButton>
      </div>
    </UCard>

    <!-- API Keys List -->
    <UCard :ui="profileSettingsCardUi">
      <template #header>
        <div class="flex items-center justify-between">
          <h2 class="text-base font-semibold text-highlighted">
            {{ t('dev_keys_header') }}
          </h2>
          <UButton
            color="primary"
            variant="solid"
            icon="i-ph-plus-bold"
            size="sm"
            class="font-semibold"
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

      <div v-else class="overflow-x-auto">
        <table class="min-w-full divide-y divide-default">
          <thead>
            <tr>
              <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                {{ t('dev_keys_col_name') }}
              </th>
              <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                {{ t('dev_keys_col_prefix') }}
              </th>
              <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                {{ t('dev_keys_col_last_used') }}
              </th>
              <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                {{ t('dev_keys_col_created') }}
              </th>
              <th class="px-4 py-3 text-right text-xs font-medium text-muted">
                {{ t('usage_col_actions') }}
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-default">
            <tr v-for="key in apiKeys" :key="key.id">
              <td class="px-4 py-4 whitespace-nowrap text-sm font-medium text-highlighted">
                {{ key.name }}
              </td>
              <td class="px-4 py-4 whitespace-nowrap text-sm text-muted">
                <code class="bg-elevated px-1.5 py-0.5 rounded">{{ key.prefix }}...</code>
              </td>
              <td class="px-4 py-4 whitespace-nowrap text-sm text-muted">
                {{ key.lastUsedAt ? formatDate(key.lastUsedAt) : t('dev_keys_last_used_never') }}
              </td>
              <td class="px-4 py-4 whitespace-nowrap text-sm text-muted">
                {{ formatDate(key.createdAt) }}
              </td>
              <td class="px-4 py-4 whitespace-nowrap text-right text-sm font-medium">
                <UButton
                  v-if="!coachingStore.isCoachingMode"
                  :aria-label="$t({ key: 'a11y_delete', ns: 'common' })"
                  color="error"
                  variant="ghost"
                  icon="i-ph-trash-bold"
                  size="xs"
                  @click="
                    () => {
                      void confirmDelete(key)
                    }
                  "
                />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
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
            :label="$t({ key: 'common_cancel', ns: 'common' })"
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

  definePageMeta({
    middleware: 'auth'
  })

  useHead(
    computed(() => ({
      title: t.value('dev_meta_title'),
      meta: [{ name: 'description', content: t.value('dev_description') }]
    }))
  )

  const loading = ref(true)
  const apiKeys = ref<any[]>([])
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
      apiKeys.value = await ($fetch as any)('/api/settings/api-keys')
    } catch (error) {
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

  function formatDate(date: string) {
    return new Date(date).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    })
  }

  onMounted(() => {
    if (!coachingStore.isCoachingMode) fetchKeys()
  })
</script>
