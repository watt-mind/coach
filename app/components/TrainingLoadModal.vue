<template>
  <UModal
    v-model:open="isOpen"
    :ui="{ content: 'sm:max-w-4xl' }"
    :title="t('training_load_title')"
    :description="t('training_load_desc_period')"
  >
    <template #body>
      <div class="space-y-6">
        <div v-if="isGarminConnected" class="flex items-center justify-end gap-1.5">
          <span class="text-xs font-medium text-muted">{{ t('training_load_includes') }}</span>
          <img
            src="/images/logos/Garmin-Tag-black-high-res.png"
            class="h-4 w-auto dark:hidden"
            alt="Garmin"
          />
          <img
            src="/images/logos/Garmin-Tag-white-high-res.png"
            class="hidden h-4 w-auto dark:block"
            alt="Garmin"
          />
        </div>

        <div class="flex items-center justify-between">
          <p class="text-sm text-muted">{{ t('training_load_desc_90') }}</p>
          <USelect
            v-model="selectedPeriod"
            :aria-label="$t({ key: 'time_period', ns: 'a11y' })"
            :items="periodOptions"
            size="xs"
            class="w-32 sm:w-36"
          />
        </div>

        <!-- PMC Chart -->
        <PMCChart :days="selectedPeriod" />
      </div>
    </template>

    <template #footer>
      <UButton
        to="/performance"
        color="primary"
        variant="solid"
        icon="i-ph-chart-bar-bold"
        trailing
        >{{ t('training_load_view_full') }}</UButton
      >
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('dashboard')

  const props = defineProps<{
    open: boolean
  }>()

  const emit = defineEmits<{
    'update:open': [value: boolean]
  }>()

  const integrationStore = useIntegrationStore()

  const isOpen = computed({
    get: () => props.open,
    set: (value) => emit('update:open', value)
  })
  const isGarminConnected = computed(() => {
    return (
      integrationStore.integrationStatus?.integrations?.some((i: any) => i.provider === 'garmin') ??
      false
    )
  })

  const selectedPeriod = ref<number | string>(90)
  const periodOptions = computed(() => [
    ...[30, 60, 90, 180].map((days) => ({
      label: t.value('training_load_days', { count: days }),
      value: days
    })),
    { label: t.value('training_load_ytd'), value: 'YTD' }
  ])
</script>
