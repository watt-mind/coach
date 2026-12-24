<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('analytics')
  const toast = useToast()
  const isCreateModalOpen = ref(false)
  const loading = ref(false)
  const deleting = ref<string | null>(null)

  interface CustomFieldDefinition {
    id: string
    entityType: 'WELLNESS' | 'WORKOUT'
    fieldKey: string
    label: string
    dataType: 'NUMBER' | 'BOOLEAN' | 'STRING'
    unit: string | null
  }

  const { data: fields, refresh } = await useFetch<CustomFieldDefinition[], Error, string & {}>(
    '/api/analytics/fields/definitions'
  )

  const newField = ref({
    entityType: 'WELLNESS' as any,
    fieldKey: '',
    label: '',
    dataType: 'NUMBER' as any,
    unit: ''
  })

  const entityOptions = computed(() => [
    { label: t.value('fields_entity_wellness'), value: 'WELLNESS' },
    { label: t.value('fields_entity_workout'), value: 'WORKOUT' }
  ])

  const typeOptions = computed(() => [
    { label: t.value('fields_type_number'), value: 'NUMBER' },
    { label: t.value('fields_type_boolean'), value: 'BOOLEAN' },
    { label: t.value('fields_type_string'), value: 'STRING' }
  ])

  async function createField() {
    if (!newField.value.fieldKey || !newField.value.label) return

    loading.value = true
    try {
      await $fetch<any, string & {}>('/api/analytics/fields/definitions', {
        method: 'POST',
        body: newField.value
      })
      toast.add({ title: t.value('fields_toast_defined'), color: 'success' })
      isCreateModalOpen.value = false
      newField.value = {
        entityType: 'WELLNESS',
        fieldKey: '',
        label: '',
        dataType: 'NUMBER',
        unit: ''
      }
      await refresh()
    } catch (e: any) {
      toast.add({
        title: t.value('fields_toast_define_failed'),
        description: e.data?.statusMessage,
        color: 'error'
      })
    } finally {
      loading.value = false
    }
  }

  async function deleteField(id: string) {
    if (!confirm(t.value('fields_confirm_remove'))) return

    deleting.value = id
    try {
      await $fetch<any, string & {}>(`/api/analytics/fields/definitions/${id}`, {
        method: 'DELETE'
      })
      toast.add({ title: t.value('fields_toast_removed'), color: 'neutral' })
      await refresh()
    } catch (e) {
      toast.add({ title: t.value('fields_toast_remove_failed'), color: 'error' })
    } finally {
      deleting.value = null
    }
  }
</script>

<template>
  <div class="space-y-4">
    <div class="flex items-center justify-between">
      <h3 class="text-sm font-black uppercase tracking-widest text-neutral-500">
        {{ t('fields_title') }}
      </h3>
      <UButton
        color="neutral"
        variant="outline"
        icon="i-lucide-plus"
        size="xs"
        :label="t('fields_define_new')"
        class="font-bold"
        @click="
          () => {
            isCreateModalOpen = true
          }
        "
      />
    </div>

    <div
      v-if="!fields?.length"
      class="p-8 text-center border-2 border-dashed border-gray-100 dark:border-gray-800 rounded-xl"
    >
      <p class="text-xs text-neutral-400 italic">{{ t('fields_empty') }}</p>
    </div>

    <div v-else class="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <div
        v-for="field in fields"
        :key="field.id"
        class="p-3 bg-white dark:bg-neutral-800 border border-gray-100 dark:border-gray-800 rounded-xl flex items-center justify-between group"
      >
        <div>
          <div class="flex items-center gap-2">
            <span class="text-xs font-bold text-gray-900 dark:text-white">{{ field.label }}</span>
            <UBadge
              size="xs"
              color="neutral"
              variant="subtle"
              class="text-[8px] font-black uppercase tracking-tighter"
            >
              {{ field.entityType }}
            </UBadge>
          </div>
          <p class="text-[9px] text-neutral-400 font-mono mt-0.5">
            {{ t('fields_key', { key: field.fieldKey }) }}
          </p>
        </div>
        <UButton
          :aria-label="$t({ key: 'a11y_delete', ns: 'common' })"
          color="error"
          variant="ghost"
          icon="i-lucide-trash"
          size="xs"
          class="hidden group-hover:flex"
          :loading="deleting === field.id"
          @click="
            () => {
              void deleteField(field.id)
            }
          "
        />
      </div>
    </div>

    <!-- Create Modal -->
    <UModal
      v-model:open="isCreateModalOpen"
      :title="t('fields_modal_title')"
      :description="t('fields_modal_description')"
    >
      <template #body>
        <div class="space-y-4">
          <UFormField :label="t('fields_scope')" :help="t('fields_scope_help')">
            <USelect v-model="newField.entityType" :items="entityOptions" class="w-full" />
          </UFormField>

          <UFormField :label="t('fields_label')" :help="t('fields_label_help')">
            <UInput
              v-model="newField.label"
              :placeholder="t('fields_label_placeholder')"
              class="w-full"
            />
          </UFormField>

          <UFormField :label="t('fields_field_key')" :help="t('fields_field_key_help')">
            <UInput
              v-model="newField.fieldKey"
              placeholder="e.g., morning_soreness"
              class="w-full font-mono"
            />
          </UFormField>

          <div class="grid grid-cols-2 gap-4">
            <UFormField :label="t('fields_data_type')" :help="t('fields_data_type_help')">
              <USelect v-model="newField.dataType" :items="typeOptions" class="w-full" />
            </UFormField>
            <UFormField :label="t('fields_unit')" :help="t('fields_unit_help')">
              <UInput v-model="newField.unit" :placeholder="t('optional')" class="w-full" />
            </UFormField>
          </div>
        </div>
      </template>
      <template #footer>
        <UButton
          :label="t('cancel')"
          color="neutral"
          variant="ghost"
          @click="
            () => {
              isCreateModalOpen = false
            }
          "
        />
        <UButton
          :label="t('fields_create')"
          color="primary"
          variant="solid"
          :loading="loading"
          @click="
            () => {
              void createField()
            }
          "
        />
      </template>
    </UModal>
  </div>
</template>
