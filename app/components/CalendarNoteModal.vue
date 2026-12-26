<template>
  <UModal
    v-model:open="isOpen"
    :title="note?.title || t('note_fallback_title')"
    :description="
      note ? formatDateRange(note.startDate, note.endDate, note.displayEndDate) : undefined
    "
  >
    <template #body>
      <div v-if="note" class="space-y-4">
        <div>
          <div class="flex items-center gap-2">
            <UBadge color="neutral" variant="subtle" size="sm" class="font-semibold">
              {{ enumLabel(note.category) }}
            </UBadge>
            <span
              v-if="note.isWeeklyNote"
              class="text-xs text-muted font-medium flex items-center gap-1"
            >
              <UIcon name="i-ph-calendar-dots-bold" class="w-4 h-4" />{{ t('note_weekly') }}</span
            >
          </div>
        </div>

        <!-- Description -->
        <div v-if="note.description" class="max-w-none">
          <MDC :value="note.description" :cache-key="`calendar-note-${note.id}`" />
        </div>
        <div v-else class="text-sm text-muted">{{ t('note_no_description') }}</div>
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

  const { formatLocalizedDate } = useLocalizedDate()

  function formatDateRange(start: string, end?: string, displayEnd?: string | null) {
    if (!start) return ''
    const format = (value: string) =>
      formatLocalizedDate(value, {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC'
      })
    const first = format(start)
    const last = format(displayEnd || end || start)
    return first === last ? first : `${first} – ${last}`
  }
</script>
