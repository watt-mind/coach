<template>
  <div class="space-y-1">
    <template v-for="(node, index) in nodes" :key="node.id">
      <!-- Gap for dropping between folders -->
      <div
        v-if="allowManage"
        class="h-2 rounded-md border border-dashed border-transparent transition-colors hover:border-primary/30 hover:bg-primary/5"
        :style="{ marginLeft: `${level * 14}px` }"
        @dragover.prevent
        @drop.prevent="handleDrop(node.parentId, node.id)"
      />

      <div
        class="group flex items-center gap-2 rounded-xl border px-3 py-2 transition-colors"
        :class="
          selectedScope === node.id
            ? 'border-primary/40 bg-primary/10 text-highlighted'
            : 'border-default bg-default hover:border-primary/20 hover:bg-muted'
        "
        :style="{ marginLeft: `${level * 14}px` }"
        :draggable="allowManage"
        @dragstart="onDragStart(node.id)"
        @dragend="$emit('drag-end')"
        @dragover.prevent
        @drop.prevent.stop="handleDrop(node.id, null)"
        @dragenter.prevent="$emit('hover-drop-scope', node.id)"
        @dragleave="$emit('hover-drop-scope', null)"
      >
        <UButton
          v-if="node.children.length"
          :aria-label="$t({ key: 'a11y_toggle', ns: 'common' })"
          size="xs"
          color="neutral"
          variant="ghost"
          :icon="expandedSet.has(node.id) ? 'i-ph-caret-down-bold' : 'i-ph-caret-right-bold'"
          class="h-6 w-6 p-0"
          @click.stop="$emit('toggle-folder', node.id)"
        />
        <div v-else-if="nodes.some((sibling: any) => sibling.children.length)" class="w-6" />

        <button
          :aria-pressed="selectedScope === node.id"
          class="flex min-w-0 flex-1 items-center gap-2 text-left"
          @click="
            () => {
              void $emit('select-scope', node.id)
            }
          "
        >
          <UIcon name="i-ph-folder-bold" class="h-4 w-4 shrink-0 text-primary" />
          <span class="truncate text-sm font-medium">{{ node.name }}</span>
        </button>

        <UDropdownMenu
          v-if="allowManage"
          :items="[
            moveItems(node, Number(index)),
            [
              {
                label: t('library_add_subfolder'),
                icon: 'i-ph-folder-plus-bold',
                onSelect: () => $emit('create-folder', node.id)
              }
            ],
            [
              {
                label: t('library_rename'),
                icon: 'i-ph-note-pencil-bold',
                onSelect: () => $emit('rename-folder', node)
              }
            ],
            [
              {
                label: t('index_delete'),
                icon: 'i-ph-trash-bold',
                color: 'error',
                onSelect: () => $emit('delete-folder', node)
              }
            ]
          ]"
          :content="{ align: 'end' }"
        >
          <UButton
            :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
            size="xs"
            color="neutral"
            variant="ghost"
            icon="i-ph-dots-three-bold"
            class="h-7 w-7 p-0 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
          />
        </UDropdownMenu>
        <UBadge color="neutral" variant="soft" size="xs" class="shrink-0">
          {{ node.subtreeCount }}
        </UBadge>
      </div>

      <TrainingPlanFolderTreeBranch
        v-if="expandedSet.has(node.id) && node.children.length"
        :nodes="node.children"
        :level="level + 1"
        :parent-id="node.id"
        :grandparent-id="parentId"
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
    </template>

    <div
      v-if="allowManage"
      class="h-2 rounded-md border border-dashed border-transparent transition-colors hover:border-primary/30 hover:bg-primary/5"
      :style="{ marginLeft: `${level * 14}px` }"
      @dragover.prevent
      @drop.prevent="handleDrop(parentId, null)"
    />
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('plans')
  defineOptions({
    name: 'TrainingPlanFolderTreeBranch'
  })

  const props = withDefaults(
    defineProps<{
      nodes: any[]
      level?: number
      parentId?: string | null
      grandparentId?: string | null
      selectedScope: string
      expandedSet: Set<string>
      draggedItem?: { type: 'folder' | 'plans'; ids: string[] } | null
      allowManage?: boolean
    }>(),
    {
      level: 0,
      allowManage: false,
      parentId: null,
      grandparentId: null,
      draggedItem: null
    }
  )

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

  const { t: tCommon } = useTranslate('common')

  // The same moves that dragging a folder does, for the keyboard.
  function moveItems(node: any, index: number) {
    const move = (parentId: string | null, beforeId: string | null) =>
      emit('move-folder', { folderId: node.id, parentId, beforeId })
    const previous = props.nodes[index - 1]
    const next = props.nodes[index + 1]

    return [
      {
        label: tCommon.value('a11y_move_up'),
        icon: 'i-ph-arrow-up-bold',
        disabled: !previous,
        onSelect: () => move(props.parentId, previous.id)
      },
      {
        label: tCommon.value('a11y_move_down'),
        icon: 'i-ph-arrow-down-bold',
        disabled: !next,
        onSelect: () => move(props.parentId, props.nodes[index + 2]?.id ?? null)
      },
      {
        label: tCommon.value('a11y_move_into_previous'),
        icon: 'i-ph-arrow-right-bold',
        disabled: !previous,
        onSelect: () => move(previous.id, null)
      },
      {
        label: tCommon.value('a11y_move_out'),
        icon: 'i-ph-arrow-left-bold',
        disabled: !props.parentId,
        onSelect: () => move(props.grandparentId, null)
      }
    ]
  }

  function onDragStart(folderId: string) {
    if (!props.allowManage) return
    emit('drag-start', { type: 'folder', ids: [folderId] })
  }

  function emitMove(parentId: string | null | undefined, beforeId: string | null) {
    if (!props.allowManage || props.draggedItem?.type !== 'folder') return
    const draggedFolderId = props.draggedItem.ids[0]
    if (!draggedFolderId) return
    if (beforeId === draggedFolderId) return
    if (parentId === draggedFolderId) return

    emit('move-folder', {
      folderId: draggedFolderId,
      parentId: parentId ?? null,
      beforeId
    })
  }

  function handleDrop(parentId: string | null | undefined, beforeId: string | null) {
    if (props.draggedItem?.type === 'folder') {
      emitMove(parentId, beforeId)
      return
    }

    if (props.draggedItem?.type === 'plans') {
      emit('drop-plans', {
        planIds: props.draggedItem.ids,
        folderId: parentId ?? null
      })
    }
  }
</script>
