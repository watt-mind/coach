<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  defineProps<{
    steps: Array<{ id: string; title?: string | null; description?: string | null }>
  }>()

  const { t } = useTranslate('public-coach')
</script>

<template>
  <ol class="grid gap-8 @4xl:auto-cols-fr @4xl:grid-flow-col">
    <li v-for="(step, index) in steps" :key="step.id" class="border-t-2 border-inverted pt-5">
      <p class="font-semibold text-primary">{{ t('step_number', { number: index + 1 }) }}</p>
      <h3 class="mt-2 text-xl font-semibold break-words text-highlighted">{{ step.title }}</h3>
      <p class="mt-2 break-words text-muted">{{ step.description }}</p>
    </li>
  </ol>
</template>
