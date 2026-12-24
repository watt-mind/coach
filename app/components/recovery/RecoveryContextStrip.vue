<template>
  <UCard
    :ui="{
      root: 'rounded-none sm:rounded-lg shadow-none sm:shadow',
      body: 'p-4 sm:p-5'
    }"
    class="overflow-hidden"
  >
    <div class="flex items-start justify-between gap-4">
      <div class="max-w-2xl">
        <p class="text-xs font-medium text-muted">{{ t('recovery_context_label') }}</p>
        <h3 class="mt-0.5 text-base font-semibold text-highlighted">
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

    <div v-if="items.length" class="mt-4 flex flex-wrap gap-2 border-t border-default pt-4">
      <button
        v-for="item in items"
        :key="item.id"
        type="button"
        class="group inline-flex min-h-11 items-center gap-2 rounded-full border border-default px-3.5 py-2 text-xs font-medium text-default transition-colors hover:bg-elevated"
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

    <div v-else class="mt-4 border-t border-default pt-4">
      <div class="flex items-start gap-3">
        <UIcon name="i-lucide-notebook-pen" class="mt-0.5 size-5 shrink-0 text-muted" />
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
</script>
