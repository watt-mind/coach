<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { z } from 'zod'
  import type { FormSubmitEvent } from '#ui/types'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('common')

  const props = defineProps<{
    issue?: any
    apiBase?: string
    updateMethod?: 'PATCH' | 'PUT'
  }>()

  const emit = defineEmits(['success', 'close'])

  const isOpen = defineModel<boolean>('open', { default: false })
  const isEditing = computed(() => !!props.issue)

  const schema = computed(() =>
    z.object({
      title: z.string().min(3, t.value('issues_form_title_min')).max(100),
      description: z.string().min(10, t.value('issues_form_description_min')).max(2000)
    })
  )

  type Schema = z.output<typeof schema.value>

  const state = reactive({
    title: props.issue?.title || '',
    description: props.issue?.description || ''
  })

  const loading = ref(false)
  const toast = useToast()
  const apiBase = computed(() => props.apiBase || '/api/issues')
  const updateMethod = computed(() => props.updateMethod || 'PATCH')

  watch(
    () => isOpen.value,
    (open) => {
      if (!open) return
      state.title = props.issue?.title || ''
      state.description = props.issue?.description || ''
    }
  )

  async function onSubmit(event: FormSubmitEvent<Schema>) {
    loading.value = true
    try {
      if (isEditing.value) {
        await $fetch<any, string & {}>(`${apiBase.value}/${props.issue.id}`, {
          method: updateMethod.value,
          body: event.data
        })
        toast.add({ title: t.value('issues_form_updated'), color: 'success' })
      } else {
        // Collect some system context automatically
        const context = {
          userAgent: navigator.userAgent,
          language: navigator.language,
          viewport: `${window.innerWidth}x${window.innerHeight}`,
          url: window.location.href
        }

        await $fetch<any, string & {}>('/api/issues', {
          method: 'POST',
          body: {
            ...event.data,
            systemContext: context
          }
        })
        toast.add({ title: t.value('issues_form_reported'), color: 'success' })
      }
      emit('success')
      isOpen.value = false
    } catch (error: any) {
      toast.add({
        title: t.value('issues_form_error'),
        description: serverError(error) || t.value('issues_form_something_wrong'),
        color: 'error'
      })
    } finally {
      loading.value = false
    }
  }
</script>

<template>
  <UModal
    v-model:open="isOpen"
    :title="t('issues_form_report_issue')"
    :description="t('issues_form_intro')"
  >
    <template #content>
      <div class="max-h-[85vh] overflow-y-auto">
        <UCard :ui="{ body: 'p-0 sm:p-6' }">
          <template #header>
            <div class="flex items-center justify-between">
              <h3 class="text-base font-semibold text-highlighted">
                {{ isEditing ? t('issues_form_edit_heading') : t('issues_form_new_heading') }}
              </h3>
              <UButton
                :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
                color="neutral"
                variant="ghost"
                icon="i-ph-x-bold"
                class="-my-1"
                @click="
                  () => {
                    isOpen = false
                  }
                "
              />
            </div>
          </template>

          <UForm :schema="schema" :state="state" class="space-y-4 p-4 sm:p-0" @submit="onSubmit">
            <UFormField
              :label="t('issues_form_title_label')"
              name="title"
              required
              :help="t('issues_form_title_help')"
              class="w-full"
            >
              <UInput
                v-model="state.title"
                :placeholder="t('issues_form_title_placeholder')"
                autofocus
                class="w-full"
              />
            </UFormField>

            <UFormField
              :label="t('issues_form_description_label')"
              name="description"
              required
              :help="t('issues_form_description_help')"
              class="w-full"
            >
              <UTextarea
                v-model="state.description"
                :placeholder="t('issues_form_description_placeholder')"
                :rows="6"
                class="w-full max-h-[40vh] overflow-y-auto resize-y"
              />
            </UFormField>

            <div class="flex justify-end gap-3 pt-4">
              <UButton
                :label="t('issues_form_cancel')"
                color="neutral"
                variant="outline"
                @click="
                  () => {
                    isOpen = false
                  }
                "
              />
              <UButton
                type="submit"
                color="primary"
                :loading="loading"
                :label="isEditing ? t('issues_form_save') : t('issues_form_submit')"
              />
            </div>
          </UForm>
        </UCard>
      </div>
    </template>
  </UModal>
</template>
