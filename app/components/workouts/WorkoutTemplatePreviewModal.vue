<template>
  <UModal
    v-model:open="isOpen"
    :title="template?.title || t('preview_modal_title')"
    :ui="{ content: 'sm:max-w-4xl md:max-w-[1200px] lg:max-w-[1400px]' }"
  >
    <template #body>
      <div>
        <WorkoutTemplatePreview
          :template="template"
          :user-ftp="userFtp"
          :sport-settings="sportSettings"
          :loading="loading"
          :generating="generating"
          @view="$emit('view')"
          @adjust="$emit('adjust')"
          @regenerate="$emit('regenerate')"
          @save="$emit('save', $event)"
        />
      </div>
    </template>
    <template #footer>
      <div class="flex items-center justify-between w-full">
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              isOpen = false
            }
          "
          >{{ t('preview_modal_close') }}</UButton
        >
        <UButton
          v-if="template"
          color="primary"
          variant="solid"
          icon="i-ph-arrow-square-out-bold"
          @click="
            () => {
              void goToFullPage()
            }
          "
        >
          {{ t('preview_modal_full_page') }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import WorkoutTemplatePreview from '~/components/workouts/WorkoutTemplatePreview.vue'

  const { t } = useTranslate('workout')

  const props = defineProps<{
    templateId: string | null
    templateOwnerScope?: 'athlete' | 'coach'
  }>()

  const emit = defineEmits<{
    'update:templateId': [value: string | null]
    view: []
    adjust: []
    regenerate: []
    save: [payload: any]
  }>()

  const isOpen = computed({
    get: () => !!props.templateId,
    set: (val) => {
      if (!val) emit('update:templateId', null)
    }
  })

  const template = ref<any>(null)
  const userFtp = ref<number | undefined>(undefined)
  const sportSettings = ref<any>(null)
  const loading = ref(false)
  const generating = ref(false)

  let request = 0
  async function fetchTemplate(id: string) {
    const current = ++request
    template.value = null
    loading.value = true
    try {
      const data: any = await $fetch<any, string & {}>(`/api/library/workouts/${id}`, {
        query: {
          scope: props.templateOwnerScope
        }
      })
      if (current !== request) return
      template.value = data.template
      userFtp.value = data.userFtp
      sportSettings.value = data.sportSettings
    } catch (error) {
      console.error('Failed to fetch template', error)
    } finally {
      if (current === request) loading.value = false
    }
  }

  watch(
    () => [props.templateId, props.templateOwnerScope],
    ([newId]) => {
      if (newId) {
        fetchTemplate(newId)
      } else {
        request++
        loading.value = false
        template.value = null
      }
    }
  )

  function goToFullPage() {
    if (props.templateId) {
      navigateTo({
        path: `/library/workouts/${props.templateId}`,
        query: props.templateOwnerScope ? { scope: props.templateOwnerScope } : undefined
      })
      isOpen.value = false
    }
  }
</script>
