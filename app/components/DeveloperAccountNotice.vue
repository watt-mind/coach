<template>
  <UAlert
    v-if="isDeveloperAccount"
    color="info"
    variant="soft"
    icon="i-ph-code-bold"
    :title="t('account_notice_title')"
    :description="t('account_notice_desc')"
    :actions="[
      {
        label: t('account_notice_switch'),
        color: 'neutral',
        variant: 'outline',
        to: '/onboarding'
      }
    ]"
  />
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('developer')
  const { data } = useAuth()
  const isDeveloperAccount = computed(() => !!data.value?.user?.isDeveloperAccount)
</script>
