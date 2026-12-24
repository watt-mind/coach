<template>
  <section
    class="flex flex-wrap items-center gap-2 rounded-xl border border-default bg-default px-4 py-3 sm:px-5"
  >
    <template v-if="items.length">
      <h2 class="mr-1 text-base font-semibold text-highlighted">
        {{ t('recovery_context_label') }}
      </h2>
      <button
        v-for="item in items"
        :key="item.id"
        type="button"
        class="inline-flex min-h-11 items-center gap-2 rounded-full border border-default px-3.5 py-2 text-xs font-medium text-default transition-colors hover:bg-elevated"
        @click="$emit('select', item)"
      >
        <span
          class="flex size-6 items-center justify-center rounded-full"
          :style="{ backgroundColor: item.color }"
        >
          <UIcon :name="item.icon" class="size-3.5 text-highlighted" />
        </span>
        <span>{{ item.label }}</span>
        <span class="text-2xs font-medium text-muted">{{ sourceLabel(item.sourceType) }}</span>
      </button>
    </template>
    <p v-else class="min-w-0 flex-1 text-sm text-muted">
      {{ t('recovery_context_empty_title') }}
    </p>
    <div class="ml-auto empty:hidden">
      <slot name="actions" />
    </div>
  </section>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  import type { RecoveryContextItem, RecoveryContextSourceType } from '~/types/recovery-context'

  const { t } = useTranslate('dashboard')

  defineProps<{
    items: RecoveryContextItem[]
  }>()

  defineEmits<{
    select: [item: RecoveryContextItem]
  }>()

  function sourceLabel(sourceType: RecoveryContextSourceType) {
    if (sourceType === 'imported') return t.value('recovery_context_source_imported')
    if (sourceType === 'manual_event') return t.value('recovery_context_source_manual')
    return t.value('recovery_context_source_checkin')
  }
</script>
