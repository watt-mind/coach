<script setup lang="ts">
  import { computed, ref } from 'vue'
  import { useTranslate } from '@tolgee/vue'
  import { cutAtCharacters } from '#shared/truncate-text'
  import { chatPreviewText, chatRoomName } from '~/utils/stored-texts'

  const { t } = useTranslate('chat')
  const roomName = (room: any) => chatRoomName(room.roomName, t.value)

  const props = defineProps<{
    rooms: any[]
    currentRoomId: string
    loading: boolean
    deleteRoom: (roomId: string) => Promise<boolean>
  }>()

  const emit = defineEmits<{
    (e: 'select', roomId: string): void
    (e: 'rename', roomId: string, newName: string): void
  }>()

  const roomToDelete = ref<string | null>(null)
  const roomToRename = ref<any | null>(null)
  const isDeleteModalOpen = ref(false)
  const isRenameModalOpen = ref(false)
  const isReportModalOpen = ref(false)
  const reportRoomId = ref<string | null>(null)
  const newRoomName = ref('')

  const isShareModalOpen = ref(false)
  const shareLink = ref('')
  const generatingShareLink = ref(false)
  const sharedRoomName = ref('')
  const sharedRoomId = ref<string | null>(null)
  const { stopSharing, generatingShareLink: stoppingShare } = useResourceShare(
    'CHAT_ROOM',
    sharedRoomId
  )

  async function endShare() {
    if (await stopSharing()) isShareModalOpen.value = false
  }

  const toast = useToast()
  const showAllRooms = ref(false)
  const ROOM_PREVIEW_LIMIT = 25

  function confirmDelete(roomId: string) {
    roomToDelete.value = roomId
    isDeleteModalOpen.value = true
  }

  function confirmRename(room: any) {
    roomToRename.value = room
    newRoomName.value = roomName(room)
    isRenameModalOpen.value = true
  }

  function confirmReport(roomId: string) {
    reportRoomId.value = roomId
    isReportModalOpen.value = true
  }

  const deleting = ref(false)

  async function handleDelete() {
    const roomId = roomToDelete.value
    if (!roomId || deleting.value) return
    deleting.value = true
    try {
      if (!(await props.deleteRoom(roomId))) return
      isDeleteModalOpen.value = false
      roomToDelete.value = null
    } finally {
      deleting.value = false
    }
  }

  const renaming = ref(false)

  async function handleRename() {
    const roomId = roomToRename.value?.roomId
    const name = newRoomName.value.trim()
    if (!roomId || !name || renaming.value) return

    renaming.value = true
    try {
      await $fetch<any, string & {}>(`/api/chat/rooms/${roomId}`, {
        method: 'PATCH',
        timeout: 60_000,
        body: { name }
      })
      emit('rename', roomId, name)
      isRenameModalOpen.value = false
      roomToRename.value = null
      toast.add({ title: t.value('toast_room_renamed'), color: 'success' })
    } catch {
      toast.add({
        title: t.value('common_error_title'),
        description: t.value('toast_room_rename_failed'),
        color: 'error'
      })
    } finally {
      renaming.value = false
    }
  }

  async function createPublicChat(room: any) {
    sharedRoomName.value = roomName(room) || t.value('controls_chat')
    sharedRoomId.value = room.roomId
    isShareModalOpen.value = true
    generatingShareLink.value = true
    shareLink.value = ''

    try {
      const response = await ($fetch as any)('/api/share/generate', {
        method: 'POST',
        body: {
          resourceType: 'CHAT_ROOM',
          resourceId: room.roomId
        }
      })
      shareLink.value = response.url
    } catch (error) {
      console.error('Failed to generate share link:', error)
      toast.add({
        title: t.value('common_error_title'),
        description: t.value('input_error_capture_failed'),
        color: 'error'
      })
      isShareModalOpen.value = false
    } finally {
      generatingShareLink.value = false
    }
  }

  function copyToClipboard(
    text: string,
    title = t.value('toast_copied'),
    description = t.value('toast_copied_clipboard')
  ) {
    navigator.clipboard.writeText(text)
    toast.add({
      title,
      description,
      color: 'success'
    })
  }

  async function summarizeRoom(roomId: string) {
    try {
      toast.add({
        title: t.value('toast_summarizing_title'),
        description: t.value('toast_summarizing_desc'),
        icon: 'i-ph-arrows-clockwise-bold',
        color: 'neutral'
      })

      await ($fetch as any)(`/api/chat/rooms/${roomId}/summarize`, {
        method: 'POST'
      })

      toast.add({
        title: t.value('toast_summarization_started_title'),
        description: t.value('toast_summarization_started_desc'),
        icon: 'i-ph-check-circle-bold',
        color: 'success'
      })
    } catch (error) {
      console.error('Failed to summarize room:', error)
      toast.add({
        title: t.value('common_error_title'),
        description: t.value('toast_summarize_failed'),
        color: 'error'
      })
    }
  }

  async function generateRoomNameAi(roomId: string) {
    try {
      toast.add({
        title: t.value('toast_generating_name_title'),
        description: t.value('toast_generating_name_desc'),
        icon: 'i-ph-sparkle-bold',
        color: 'neutral'
      })

      await ($fetch as any)(`/api/chat/rooms/${roomId}/summarize`, {
        method: 'POST',
        body: { forceRename: true }
      })

      toast.add({
        title: t.value('toast_naming_started_title'),
        description: t.value('toast_naming_started_desc'),
        icon: 'i-ph-check-circle-bold',
        color: 'success'
      })
    } catch (error) {
      console.error('Failed to trigger AI renaming:', error)
      toast.add({
        title: t.value('common_error_title'),
        description: t.value('toast_ai_rename_failed'),
        color: 'error'
      })
    }
  }

  function getDropdownItems(room: any) {
    return [
      [
        {
          label: t.value('sidebar_rename_chat'),
          icon: 'i-ph-note-pencil-bold',
          onSelect: () => confirmRename(room)
        },
        {
          label: t.value('sidebar_generate_ai_name'),
          icon: 'i-ph-sparkle-bold',
          onSelect: () => generateRoomNameAi(room.roomId)
        },
        {
          label: t.value('sidebar_summarize_optimize'),
          icon: 'i-ph-sliders-horizontal-bold',
          onSelect: () => summarizeRoom(room.roomId)
        },
        {
          label: t.value('sidebar_share_chat'),
          icon: 'i-ph-share-network-bold',
          onSelect: () => createPublicChat(room)
        },
        {
          label: t.value('sidebar_copy_room_id'),
          icon: 'i-ph-clipboard-bold',
          onSelect: () =>
            copyToClipboard(
              room.roomId,
              t.value('sidebar_room_id_copied'),
              t.value('sidebar_room_id_copied_desc')
            )
        }
      ],
      [
        {
          label: t.value('sidebar_report_issue'),
          icon: 'i-ph-flag-bold',
          onSelect: () => confirmReport(room.roomId)
        },
        {
          label: t.value('sidebar_delete_room'),
          icon: 'i-ph-trash-bold',
          color: 'error' as const,
          onSelect: () => confirmDelete(room.roomId)
        }
      ]
    ]
  }

  function getRoomPreview(room: any) {
    // One line of plain text, without the Markdown marks of the answer.
    const content = chatPreviewText(room.lastMessage?.content, t.value)
      .replace(/[*_`#>|]+/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    return content.length > 50 ? `${cutAtCharacters(content, 50)}...` : content
  }

  const visibleRooms = computed(() =>
    showAllRooms.value ? props.rooms : props.rooms.slice(0, ROOM_PREVIEW_LIMIT)
  )

  const hasMoreRooms = computed(() => props.rooms.length > ROOM_PREVIEW_LIMIT)

  const dropdownItemsByRoomId = computed(() => {
    const itemsByRoomId = new Map<string, ReturnType<typeof getDropdownItems>>()
    for (const room of visibleRooms.value) {
      itemsByRoomId.set(room.roomId, getDropdownItems(room))
    }
    return itemsByRoomId
  })
</script>

<template>
  <div class="flex-1 overflow-y-auto py-2 px-1">
    <div v-if="loading" class="space-y-2 py-4 px-1">
      <div v-for="i in 5" :key="i" class="flex items-center gap-2 px-1 py-2">
        <USkeleton class="h-9 w-9 rounded-full" />
        <div class="flex-1 space-y-2">
          <USkeleton class="h-3 w-3/4" />
          <USkeleton class="h-2 w-1/2" />
        </div>
      </div>
    </div>

    <div v-else-if="rooms.length > 0" class="space-y-0.5 px-1">
      <div
        v-for="room in visibleRooms"
        :key="room.roomId"
        v-memo="[
          room.roomId,
          room.roomName,
          room.lastMessage?.content,
          currentRoomId === room.roomId
        ]"
        class="group flex items-center gap-2 rounded-lg px-1.5 py-1.5 text-left transition-colors hover:bg-muted"
        :class="currentRoomId === room.roomId ? 'bg-primary/10' : ''"
      >
        <button
          type="button"
          class="flex min-w-0 flex-1 items-center gap-2 text-left"
          @click="
            () => {
              void emit('select', room.roomId)
            }
          "
        >
          <div class="min-w-0 flex-1">
            <p
              class="truncate text-sm font-medium"
              :class="currentRoomId === room.roomId ? 'text-primary' : 'text-highlighted'"
            >
              {{ roomName(room) }}
            </p>
            <p v-if="getRoomPreview(room)" class="truncate text-xs text-muted">
              {{ getRoomPreview(room) }}
            </p>
          </div>
        </button>

        <UDropdownMenu
          :items="dropdownItemsByRoomId.get(room.roomId) || []"
          :content="{ align: 'end' }"
        >
          <UButton
            :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
            icon="i-ph-dots-three-bold"
            color="neutral"
            variant="ghost"
            size="xs"
            class="-mr-1 size-10 justify-center opacity-100 transition-opacity lg:size-8 lg:opacity-0 lg:group-hover:opacity-100"
            @click.stop
          />
        </UDropdownMenu>
      </div>

      <UButton
        v-if="hasMoreRooms"
        :aria-expanded="showAllRooms"
        variant="ghost"
        color="neutral"
        class="mt-2 w-full justify-center"
        @click="
          () => {
            showAllRooms = !showAllRooms
          }
        "
      >
        {{
          showAllRooms
            ? t('list_show_fewer')
            : t('list_show_more', { count: rooms.length - ROOM_PREVIEW_LIMIT })
        }}
      </UButton>
    </div>

    <div v-else class="px-4 py-8 text-left text-sm text-muted">
      {{ t('sidebar_empty_history') }}
    </div>

    <UiSaveModal
      v-if="isRenameModalOpen"
      v-model:open="isRenameModalOpen"
      :saving="renaming"
      :title="t('modal_rename_title')"
      :description="t('modal_rename_desc')"
    >
      <template #body>
        <div class="space-y-4">
          <UFormField :label="t('sidebar_rename_chat')">
            <UInput
              v-model="newRoomName"
              :placeholder="t('modal_rename_placeholder')"
              autofocus
              @keyup.enter="handleRename"
            />
          </UFormField>
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-3">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                isRenameModalOpen = false
              }
            "
          >
            {{ t('action_cancel') }}
          </UButton>
          <UButton
            :loading="renaming"
            :disabled="!newRoomName.trim()"
            @click="
              () => {
                void handleRename()
              }
            "
          >
            {{ t('modal_rename_save') }}
          </UButton>
        </div>
      </template>
    </UiSaveModal>

    <UModal
      v-if="isShareModalOpen"
      v-model:open="isShareModalOpen"
      :title="t('modal_share_title', { name: sharedRoomName })"
      :description="t('modal_share_desc')"
    >
      <template #body>
        <div v-if="generatingShareLink" class="flex items-center justify-center py-8">
          <UIcon name="i-ph-circle-notch-bold" class="h-8 w-8 animate-spin text-primary" />
        </div>
        <div v-else-if="shareLink" class="space-y-4">
          <div class="flex gap-2">
            <UInput
              v-model="shareLink"
              :aria-label="$t({ key: 'share_link', ns: 'a11y' })"
              readonly
              class="flex-1"
            />
            <UButton
              icon="i-ph-clipboard-bold"
              color="neutral"
              variant="outline"
              @click="
                () => {
                  void copyToClipboard(shareLink)
                }
              "
            >
              {{ t('modal_share_copy') }}
            </UButton>
          </div>
          <p class="text-xs text-muted">
            {{ t('modal_share_note') }}
          </p>
          <ShareStopButton
            :loading="stoppingShare"
            @stop="
              () => {
                void endShare()
              }
            "
          />
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end">
          <UButton
            :label="t('action_cancel')"
            color="neutral"
            variant="outline"
            @click="
              () => {
                isShareModalOpen = false
              }
            "
          />
        </div>
      </template>
    </UModal>

    <UModal
      v-if="isReportModalOpen"
      v-model:open="isReportModalOpen"
      :title="t('sidebar_report_issue')"
      :description="t('modal_rename_desc')"
    >
      <template #body>
        <AiFeedbackForm
          :room-id="reportRoomId || undefined"
          @cancel="isReportModalOpen = false"
          @submit="isReportModalOpen = false"
        />
      </template>
    </UModal>

    <UiSaveModal
      v-if="isDeleteModalOpen"
      v-model:open="isDeleteModalOpen"
      :saving="deleting"
      :title="t('modal_delete_title')"
      :description="t('modal_delete_desc')"
    >
      <template #body>
        <p class="text-sm text-muted">
          {{ t('modal_delete_confirm_text') }}
        </p>
      </template>
      <template #footer>
        <div class="flex justify-end gap-3">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                isDeleteModalOpen = false
              }
            "
          >
            {{ t('action_cancel') }}
          </UButton>
          <UButton
            color="error"
            :loading="deleting"
            @click="
              () => {
                void handleDelete()
              }
            "
          >
            {{ t('sidebar_delete_room') }}
          </UButton>
        </div>
      </template>
    </UiSaveModal>
  </div>
</template>
