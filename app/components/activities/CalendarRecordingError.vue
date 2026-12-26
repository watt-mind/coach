<template>
  <div role="alert" class="flex items-center justify-between gap-3 text-sm text-error">
    {{ t('errors_recordings_failed') }}
    <UButton size="sm" color="neutral" variant="outline" @click="$emit('retry')">
      {{ tCommon('retry') }}
    </UButton>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  defineEmits<{ retry: [] }>()
  const { t } = useTranslate('activities')
  const { t: tCommon } = useTranslate('common')
</script>
