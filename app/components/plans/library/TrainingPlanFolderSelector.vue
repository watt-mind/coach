<template>
  <div class="space-y-3">
    <div class="flex items-center justify-between gap-2">
      <div class="text-xs font-medium text-muted">
        {{ title }}
      </div>
      <UButton
        v-if="allowManage"
        size="xs"
        color="neutral"
        variant="outline"
        icon="i-ph-folder-plus-bold"
        @click="
          () => {
            void $emit('create-folder', null)
          }
        "
      >
        {{ t('library_new_folder') }}
      </UButton>
    </div>

    <div class="space-y-1">
      <button
        :aria-pressed="selectedScope === 'all'"
        class="flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-left transition-colors"
        :class="
          selectedScope === 'all'
            ? 'border-primary/40 bg-primary/10 text-highlighted'
            : 'border-default bg-default hover:border-primary/20 hover:bg-muted'
        "
        @click="
          () => {
            void $emit('select-scope', 'all')
          }
        "
      >
        <UIcon name="i-ph-squares-four-bold" class="h-4 w-4 shrink-0 text-primary" />
        <span class="flex-1 text-sm font-medium">{{ t('library_show_all') }}</span>
        <UBadge color="neutral" variant="soft" size="xs">{{ counts.total }}</UBadge>
      </button>

      <button
        :aria-pressed="selectedScope === 'unfiled'"
        class="flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-left transition-colors"
        :class="
          selectedScope === 'unfiled'
            ? 'border-primary/40 bg-primary/10 text-highlighted'
            : 'border-default bg-default hover:border-primary/20 hover:bg-muted'
        "
        @click="
          () => {
            void $emit('select-scope', 'unfiled')
          }
        "
        @dragover.prevent="canDropPlans && $emit('hover-drop-scope', 'unfiled')"
        @dragleave="$emit('hover-drop-scope', null)"
        @drop.prevent="emitPlanDrop(null)"
      >
        <UIcon name="i-ph-tray-bold" class="h-4 w-4 shrink-0 text-primary" />
        <span class="flex-1 text-sm font-medium">{{ t('library_unfiled') }}</span>
        <UBadge color="neutral" variant="soft" size="xs">{{ counts.unfiled }}</UBadge>
      </button>
    </div>

    <TrainingPlanFolderTreeBranch
      :nodes="tree"
      :selected-scope="selectedScope"
      :expanded-set="expandedSet"
      :dragged-item="draggedItem"
      :allow-manage="allowManage"
      @select-scope="$emit('select-scope', $event)"
      @toggle-folder="$emit('toggle-folder', $event)"
      @create-folder="$emit('create-folder', $event)"
      @rename-folder="$emit('rename-folder', $event)"
      @delete-folder="$emit('delete-folder', $event)"
      @move-folder="$emit('move-folder', $event)"
      @drop-plans="$emit('drop-plans', $event)"
      @drag-start="$emit('drag-start', $event)"
      @drag-end="$emit('drag-end')"
      @hover-drop-scope="$emit('hover-drop-scope', $event)"
    />
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import TrainingPlanFolderTreeBranch from '~/components/plans/library/TrainingPlanFolderTreeBranch.vue'

  const { t } = useTranslate('plans')

  const props = defineProps<{
    title?: string
    tree: any[]
    counts: { total: number; unfiled: number }
    selectedScope: string
    expandedSet: Set<string>
    draggedItem?: { type: 'folder' | 'plans'; ids: string[] } | null
    allowManage?: boolean
  }>()

  const emit = defineEmits<{
    'select-scope': [scope: string]
    'toggle-folder': [folderId: string]
    'create-folder': [parentId: string | null]
    'rename-folder': [folder: any]
    'delete-folder': [folder: any]
    'move-folder': [payload: { folderId: string; parentId: string | null; beforeId: string | null }]
    'drop-plans': [payload: { planIds: string[]; folderId: string | null }]
    'drag-start': [payload: { type: 'folder'; ids: string[] }]
    'drag-end': []
    'hover-drop-scope': [scope: string | null]
  }>()

  const canDropPlans = computed(() => props.draggedItem?.type === 'plans')

  function emitPlanDrop(folderId: string | null) {
    if (props.draggedItem?.type !== 'plans') return

    emit('drop-plans', {
      planIds: props.draggedItem.ids,
      folderId
    })
  }
</script>
