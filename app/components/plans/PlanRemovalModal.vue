<template>
  <UModal
    :open="open"
    :title="title"
    :description="description"
    @update:open="
      (value) => {
        if (!value) emit('cancel')
      }
    "
  >
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              emit('cancel')
            }
          "
          >{{ t('dashboard_cancel') }}</UButton
        >
        <UButton
          color="error"
          @click="
            () => {
              emit('confirm')
            }
          "
          >{{ confirmLabel }}</UButton
        >
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  /** Asks before an edit of a plan takes generated sessions off the calendar. */
  defineProps<{ open: boolean; title: string; description: string; confirmLabel: string }>()
  const emit = defineEmits<{ confirm: []; cancel: [] }>()

  const { t } = useTranslate('plans')
</script>
