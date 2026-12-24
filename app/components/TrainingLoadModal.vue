<template>
  <UModal v-model:open="isOpen" class="sm:max-w-4xl" :title="t('training_load_title')">
    <template #header>
      <div class="flex w-full items-start justify-between gap-6">
        <div class="min-w-0">
          <div>{{ t('training_load_title') }}</div>
          <p class="mt-2 text-sm text-gray-500 dark:text-gray-400">
            {{ t('training_load_desc_period') }}
          </p>
        </div>

        <div class="flex shrink-0 flex-col items-end gap-2">
          <UButton
            icon="i-heroicons-x-mark"
            color="neutral"
            variant="ghost"
            size="sm"
            :aria-label="t('training_load_close')"
            class="-mr-2"
            @click="
              () => {
                isOpen = false
              }
            "
          />

          <div v-if="isGarminConnected" class="flex items-center gap-1.5 whitespace-nowrap">
            <span
              class="text-[10px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-widest"
              >{{ t('training_load_includes') }}</span
            >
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
        </div>
      </div>
    </template>

    <template #body>
      <div class="space-y-6">
        <div class="flex items-center justify-between">
          <p class="text-sm text-gray-500 dark:text-gray-400">{{ t('training_load_desc_90') }}</p>
          <USelect v-model="selectedPeriod" :items="periodOptions" size="xs" class="w-32 sm:w-36" />
        </div>

        <!-- PMC Chart -->
        <PMCChart :days="selectedPeriod" />

        <!-- Actions -->
        <div class="flex justify-end pt-4 border-t border-gray-200 dark:border-gray-700">
          <UButton
            to="/performance"
            color="primary"
            variant="solid"
            icon="i-heroicons-chart-bar"
            trailing
            >{{ t('training_load_view_full') }}</UButton
          >
        </div>
      </div>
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
