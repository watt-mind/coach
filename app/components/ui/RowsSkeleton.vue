<template>
  <div class="divide-y divide-default" role="status">
    <span class="sr-only">{{ t('help_loading') }}</span>
    <div v-for="row in rows" :key="row" class="flex h-14 items-center gap-4 px-4 sm:px-5">
      <USkeleton class="h-4 w-16 shrink-0" />
      <USkeleton class="h-4 max-w-80 flex-1" />
      <USkeleton class="ml-auto h-4 w-12 shrink-0" />
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  /** The outline of a list or table while it loads, as tall as it will be. */
  const { rows = 5 } = defineProps<{ rows?: number }>()

  const { t } = useTranslate('common')
</script>
