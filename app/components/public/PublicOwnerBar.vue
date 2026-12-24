<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  defineProps<{ editing: boolean; path: string }>()

  const { t } = useTranslate('public-coach')
</script>

<!-- Only the owner of the page sees this. -->
<template>
  <div class="border-b border-default bg-default">
    <div class="public-wrap flex flex-wrap items-center justify-between gap-3 py-3">
      <p class="text-sm text-muted">{{ editing ? t('start_owner_hint') : t('pp_owner_view') }}</p>
      <div class="flex flex-wrap gap-2">
        <slot />
        <UButton v-if="editing" :to="path" color="neutral" variant="outline" class="min-h-11">
          {{ t('start_exit_edit') }}
        </UButton>
        <UButton v-else :to="`${path}?edit=1`" class="min-h-11">{{ t('start_edit') }}</UButton>
      </div>
    </div>
  </div>
</template>
