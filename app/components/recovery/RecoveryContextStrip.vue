<template>
  <UCard
    :ui="{
      root: 'rounded-none sm:rounded-lg shadow-none sm:shadow border border-error/25 bg-default',
      body: 'p-4 sm:p-5'
    }"
    class="overflow-hidden"
  >
    <div class="flex items-start justify-between gap-4">
      <div class="max-w-2xl">
        <div class="flex items-center gap-2">
          <div class="flex size-9 items-center justify-center rounded-xl bg-error/10 text-error">
            <UIcon name="i-lucide-heart-handshake" class="size-4.5" />
          </div>
          <p class="text-xs font-semibold text-error">
            {{ t('recovery_context_label') }}
          </p>
        </div>
        <h3 class="text-base font-semibold text-highlighted mt-3">
          {{ t('recovery_context_strip_title') }}
        </h3>
        <p class="mt-1 text-sm leading-relaxed text-toned">
          {{ t('recovery_context_strip_description') }}
        </p>
      </div>
      <div class="shrink-0">
        <slot name="actions" />
      </div>
    </div>

    <div v-if="items.length" class="mt-4 flex flex-wrap gap-2 border-t border-error/25 pt-4">
      <button
        v-for="item in items"
        :key="item.id"
        type="button"
        class="group inline-flex min-h-11 items-center gap-2 rounded-full border px-3.5 py-2 text-xs font-semibold transition"
        :class="chipClass(item.sourceType)"
        @click="
          () => {
            void $emit('select', item)
          }
        "
      >
        <div
          class="flex size-6 items-center justify-center rounded-full"
          :style="{ backgroundColor: item.color }"
        >
          <UIcon :name="item.icon" class="size-3.5 text-highlighted" />
        </div>
        <span>{{ item.label }}</span>
        <span class="text-2xs font-medium text-muted">{{ sourceLabel(item.sourceType) }}</span>
      </button>
    </div>

    <div v-else class="mt-4 border-t border-error/25 pt-4">
      <div class="flex items-start gap-3 rounded-xl bg-error/10 px-1 py-1">
        <div
          class="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-default text-error"
        >
          <UIcon name="i-lucide-notebook-pen" class="size-4" />
        </div>
        <div class="min-w-0 flex-1">
          <p class="font-medium text-highlighted">
            {{ t('recovery_context_empty_title') }}
          </p>
          <p class="mt-1 text-sm leading-relaxed text-toned">
            {{ t('recovery_context_empty_description') }}
          </p>
        </div>
      </div>
    </div>
  </UCard>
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

  function chipClass(sourceType: RecoveryContextSourceType) {
    if (sourceType === 'imported') {
      return 'border-default bg-default text-default hover:border-default hover:text-default'
    }
    if (sourceType === 'manual_event') {
      return 'border-warning/25 bg-default text-warning hover:border-warning/25'
    }
    return 'border-success/25 bg-default text-success hover:border-success/25'
  }
</script>
