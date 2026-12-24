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
            <UBadge color="neutral" variant="subtle" size="sm" class="font-semibold">
              {{ enumLabel(note.category) }}
            </UBadge>
            <span
              v-if="note.isWeeklyNote"
              class="text-xs text-primary font-medium flex items-center gap-1"
            >
              <UIcon name="i-ph-calendar-dots-bold" class="w-4 h-4" />{{ t('note_weekly') }}</span
            >
          </div>
          <div class="text-sm text-muted">
            {{ formatDateRange(note.startDate, note.endDate, note.displayEndDate) }}
          </div>
        </div>

        <!-- Description -->
        <div v-if="note.description" class="max-w-none border-t pt-4">
          <MDC :value="note.description" />
        </div>
        <div v-else class="text-sm text-muted py-4">{{ t('note_no_description') }}</div>
      </div>
    </template>

    <template #footer>
      <div class="flex justify-between w-full">
        <div class="text-2xs text-muted flex flex-col">
          <span>{{ t('note_source', { value: note?.source }) }}</span>
          <span>{{ t('note_external_id', { value: note?.externalId }) }}</span>
        </div>
        <UButton
          color="neutral"
          variant="outline"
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
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { useTranslate } from '@tolgee/vue'

  const { enumLabel } = useEnumLabel()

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
