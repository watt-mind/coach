<template>
  <UAlert
    v-if="hasImplausiblePace"
    color="warning"
    variant="subtle"
    icon="i-heroicons-exclamation-triangle"
    :title="t('threshold_pace_notice_title')"
    :description="t('threshold_pace_notice_desc')"
    :actions="[
      {
        label: t('threshold_pace_notice_button'),
        to: '/profile/settings?tab=sports',
        color: 'warning',
        variant: 'solid'
      }
    ]"
    class="mb-6"
  />
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { isImplausibleThresholdPace } from '#shared/threshold-pace-plausibility'

  const { t } = useTranslate('dashboard')
  const userStore = useUserStore()

  const hasImplausiblePace = computed(() =>
    Boolean(userStore.profile?.sportSettings?.some(isImplausibleThresholdPace))
  )
</script>
