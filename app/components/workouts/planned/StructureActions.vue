<template>
  <div class="flex shrink-0 items-center gap-1">
    <UButton
      v-if="canEdit"
      size="sm"
      color="neutral"
      variant="ghost"
      icon="i-ph-note-pencil-bold"
      :class="editing && 'bg-primary/10 text-primary'"
      :aria-pressed="editing"
      @click="toggleEdit"
    >
      {{ t('view_edit') }}
    </UButton>
    <UDropdownMenu :items="items" :content="{ align: 'end' }">
      <UButton
        size="sm"
        color="neutral"
        variant="ghost"
        icon="i-ph-dots-three-bold"
        :loading="generating"
        :aria-label="t('view_more')"
      />
    </UDropdownMenu>
    <UModal
      v-model:open="showDiscard"
      :title="t('steps_discard_title')"
      :description="t('steps_discard_desc')"
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                showDiscard = false
              }
            "
          >
            {{ t('detail_structure_changed_keep') }}
          </UButton>
          <UButton color="error" @click="discard">{{ t('steps_discard_confirm') }}</UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { hasStructureDraft } from '~/utils/structure-draft'

  const props = defineProps<{
    editing: boolean
    canEdit?: boolean
    generating?: boolean
    messages?: boolean
  }>()
  const emit = defineEmits<{
    'add-messages': []
    view: []
    adjust: []
    edit: []
    regenerate: []
  }>()

  const { t } = useTranslate('planned-workout')

  const showDiscard = ref(false)

  function toggleEdit() {
    if (props.editing && hasStructureDraft.value) showDiscard.value = true
    else emit('edit')
  }

  function discard() {
    showDiscard.value = false
    emit('edit')
  }

  const items = computed(() => [
    [
      ...(props.messages
        ? [
            {
              label: t.value('view_add_messages'),
              icon: 'i-ph-chat-circle-dots-bold',
              onSelect: () => emit('add-messages')
            }
          ]
        : []),
      { label: t.value('view_view'), icon: 'i-ph-eye-bold', onSelect: () => emit('view') },
      {
        label: t.value('view_adjust'),
        icon: 'i-ph-sliders-horizontal-bold',
        onSelect: () => emit('adjust')
      },
      {
        label: t.value('detail_regenerate'),
        icon: 'i-ph-arrows-clockwise-bold',
        disabled: props.generating,
        onSelect: () => emit('regenerate')
      }
    ]
  ])
</script>
