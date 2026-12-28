<template>
  <UiSaveModal v-model:open="open" :saving="saving" :title="title" :description="description">
    <template #body>
      <div class="space-y-4">
        <UFormField :label="nameLabel" :error="nameError" required>
          <UInput v-model="form.name" :maxlength="100" class="w-full" />
        </UFormField>
        <UFormField :label="t('group_description_label')">
          <UTextarea v-model="form.description" :maxlength="500" class="w-full" />
        </UFormField>
      </div>
    </template>
    <template #footer>
      <UButton
        :label="t('team_action_cancel')"
        color="neutral"
        variant="outline"
        :disabled="saving"
        @click="open = false"
      />
      <UButton :label="t('edit_name_submit')" :loading="saving" @click="save" />
    </template>
  </UiSaveModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  /** Changes the name and description of a team or an athlete group. */
  const props = defineProps<{
    /** The team or group, as the API knows it. */
    endpoint: string
    current: { name?: string | null; description?: string | null }
    title: string
    description: string
    nameLabel: string
  }>()
  const emit = defineEmits<{ saved: [] }>()
  const open = defineModel<boolean>('open', { default: false })

  const { t } = useTranslate('coaching')
  const { serverError } = useServerMessage()
  const toast = useToast()

  const form = ref({ name: '', description: '' })
  const saving = ref(false)
  const triedToSave = ref(false)
  const nameError = computed(() =>
    triedToSave.value && form.value.name.trim().length < 2 ? t.value('name_too_short') : undefined
  )

  watch(
    open,
    (isOpen) => {
      if (!isOpen) return
      form.value = {
        name: props.current.name || '',
        description: props.current.description || ''
      }
      triedToSave.value = false
    },
    { immediate: true }
  )

  async function save() {
    triedToSave.value = true
    if (nameError.value) return
    saving.value = true
    try {
      await $fetch<any, string & {}>(props.endpoint, {
        method: 'PATCH',
        timeout: 60_000,
        body: form.value
      })
      toast.add({ title: t.value('edit_name_saved'), color: 'success' })
      open.value = false
      emit('saved')
    } catch (error) {
      toast.add({
        title: t.value('edit_name_failed'),
        description: serverError(error),
        color: 'error'
      })
    } finally {
      saving.value = false
    }
  }
</script>
