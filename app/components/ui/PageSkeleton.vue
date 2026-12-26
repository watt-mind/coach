<template>
  <div class="space-y-4 sm:space-y-6" role="status">
    <span class="sr-only">{{ t('help_loading') }}</span>
    <div v-if="title" class="space-y-2">
      <USkeleton class="h-7 w-2/3 max-w-80" />
      <USkeleton class="h-4 w-1/3 max-w-48" />
    </div>
    <UCard v-for="card in cards" :key="card">
      <USkeleton class="h-5 w-1/3 max-w-40" />
      <USkeleton class="mt-4 h-4 w-full" />
      <USkeleton class="mt-2 h-4 w-3/4" />
      <USkeleton v-if="card > 1" class="mt-4 h-32 w-full rounded-lg" />
    </UCard>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  /** The outline of a page while it loads: a title and its cards. */
  const { title = false, cards = 2 } = defineProps<{
    /** For pages whose title is only known once they are loaded. */
    title?: boolean
    cards?: number
  }>()

  const { t } = useTranslate('common')
</script>
