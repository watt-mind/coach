<template>
  <UModal
    v-model:open="isOpen"
    :title="note?.title || t('note_fallback_title')"
    :description="t('note_description')"
  >
    <template #body>
      <div v-if="note" class="space-y-4">
        <!-- Header Info -->
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <UBadge color="neutral" variant="subtle" size="sm" class="font-bold">
              {{ note.category }}
            </UBadge>
            <span
              v-if="note.isWeeklyNote"
              class="text-xs text-primary-500 font-medium flex items-center gap-1"
            >
              <UIcon name="i-heroicons-calendar-days" class="w-4 h-4" />{{ t('note_weekly') }}</span
            >
          </div>
          <div class="text-sm text-gray-500">
            {{ formatDateRange(note.startDate, note.endDate, note.displayEndDate) }}
          </div>
        </div>

        <!-- Description -->
        <div v-if="note.description" class="max-w-none border-t dark:border-gray-800 pt-4">
          <MDC :value="note.description" />
        </div>
        <div v-else class="text-sm text-gray-400 italic py-4">{{ t('note_no_description') }}</div>
      </div>
    </template>

    <template #footer>
      <div class="flex justify-between w-full">
        <div class="text-[10px] text-gray-400 flex flex-col">
          <span>{{ t('note_source', { value: note?.source }) }}</span>
          <span>{{ t('note_external_id', { value: note?.externalId }) }}</span>
        </div>
        <UButton
          color="neutral"
          variant="ghost"
          @click="
            () => {
              isOpen = false
            }
          "
          >{{ t('note_close') }}</UButton
        >
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('activities')

  const props = defineProps<{
    note: any
  }>()

  const isOpen = defineModel<boolean>('open', { default: false })

  const { formatDateTime, formatDateUTC } = useFormat()

  function formatDateRange(start: string, end?: string, displayEnd?: string | null) {
    if (!start) return ''
    const startDate = new Date(start)
    const normalizedEnd = displayEnd || end

    if (!normalizedEnd) {
      return formatDateUTC(startDate, 'MMMM do, yyyy')
    }

    const endDate = new Date(normalizedEnd)

    // If same day
    if (formatDateUTC(startDate, 'yyyy-MM-dd') === formatDateUTC(endDate, 'yyyy-MM-dd')) {
      return formatDateUTC(startDate, 'MMMM do, yyyy')
    }

    return `${formatDateUTC(startDate, 'MMM do')} - ${formatDateUTC(endDate, 'MMM do, yyyy')}`
  }
</script>
