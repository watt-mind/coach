<template>
  <div class="flex flex-col items-center justify-center h-full text-center p-6 text-muted">
    <div class="mb-6 p-4 rounded-full bg-primary-50 dark:bg-primary-900/20">
      <UIcon name="i-heroicons-sparkles" class="w-10 h-10 text-primary-500" />
    </div>
    <h2 class="text-lg font-semibold text-highlighted mb-2">{{ t('welcome_title') }}</h2>
    <p class="max-w-sm mb-8 text-sm">
      {{ t('welcome_description') }}
    </p>

    <div class="grid gap-4 max-w-sm w-full text-left">
      <div
        class="flex items-start gap-3 p-4 rounded-xl bg-default border border-default shadow-sm hover:border-primary-200 dark:hover:border-primary-800 transition-colors"
      >
        <div class="p-2 rounded-lg bg-primary-50 dark:bg-primary-950/50 shrink-0">
          <UIcon name="i-heroicons-chat-bubble-left-right" class="w-5 h-5 text-primary-500" />
        </div>
        <div>
          <span class="font-semibold text-highlighted block text-sm mb-0.5">{{
            t('welcome_tip_fresh_title')
          }}</span>
          <span class="text-xs leading-relaxed">{{ t('welcome_tip_fresh_desc') }}</span>
        </div>
      </div>

      <div
        class="flex items-start gap-3 p-4 rounded-xl bg-default border border-default shadow-sm hover:border-primary-200 dark:hover:border-primary-800 transition-colors"
      >
        <div class="p-2 rounded-lg bg-primary-50 dark:bg-primary-950/50 shrink-0">
          <UIcon name="i-heroicons-bolt" class="w-5 h-5 text-primary-500" />
        </div>
        <div>
          <span class="font-semibold text-highlighted block text-sm mb-0.5">{{
            t('welcome_tip_specific_title')
          }}</span>
          <span class="text-xs leading-relaxed">{{ t('welcome_tip_specific_desc') }}</span>
        </div>
      </div>

      <!-- Disclaimer -->
      <div
        class="mt-4 flex items-center gap-2 p-3 rounded-lg bg-orange-50 dark:bg-orange-950/20 border border-orange-100 dark:border-orange-900/30 text-orange-600 dark:text-orange-400"
      >
        <UIcon name="i-heroicons-exclamation-triangle" class="w-4 h-4 shrink-0" />
        <span class="text-2xs leading-tight text-left">{{ t('welcome_disclaimer') }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  const { t } = useTranslate('chat')
</script>
