<template>
  <p
    data-testid="excluded-food-warning"
    class="flex items-center gap-1 text-2xs font-semibold text-warning-600 dark:text-warning-400"
  >
    <UIcon name="i-lucide-alert-triangle" class="size-3 shrink-0" />
    {{ t('excluded_food_warning') }}
  </p>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('nutrition')
</script>
