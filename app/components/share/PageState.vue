<!-- A shared page without its data: still loading, or a link that is wrong or has expired. -->
<template>
  <div v-if="loading" class="public-wrap public-section flex flex-col items-center gap-4">
    <UIcon name="i-ph-circle-notch-bold" class="size-8 animate-spin text-primary" />
    <p class="text-sm text-muted">{{ message }}</p>
  </div>
  <section v-else class="brand-surface bg-default">
    <div class="public-wrap py-10 lg:py-16">
      <h1 class="public-title">{{ t('common_unavailable') }}</h1>
      <p class="public-lead mt-4">{{ message }}</p>
      <UButton :to="localePath('/')" size="xl" class="public-action mt-8">
        {{ t('common_go_home') }}
      </UButton>
    </div>
  </section>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  defineProps<{ message: string; loading?: boolean }>()

  const { t } = useTranslate('share')
  const localePath = useLocalePath()
</script>
