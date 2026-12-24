<template>
  <UCard
    :ui="{
      root: 'rounded-xl ',
      body: 'p-4 sm:p-6'
    }"
  >
    <template #header>
      <div class="flex items-center justify-between gap-3">
        <div>
          <h3 class="text-base font-semibold text-highlighted">
            {{ t('index_performance_trajectory') }}
          </h3>
        </div>
        <UButton
          :aria-label="$t({ key: 'a11y_settings', ns: 'common' })"
          icon="i-ph-gear-six-bold"
          color="neutral"
          variant="ghost"
          size="xs"
          @click="
            () => {
              void $emit('settings')
            }
          "
        />
      </div>
    </template>

    <div v-if="loading" class="h-[300px] flex items-center justify-center">
      <UIcon name="i-ph-circle-notch-bold" class="size-8 animate-spin text-muted" />
    </div>
    <div v-else class="h-[300px]">
      <ClientOnly>
        <TrendChart :data="data" type="workout" :settings="settings" :plugins="[ChartDataLabels]" />
      </ClientOnly>
    </div>
  </UCard>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  import TrendChart from '~/components/TrendChart.vue'
  import ChartDataLabels from 'chartjs-plugin-datalabels'

  const { t } = useTranslate('workout')

  defineProps<{
    loading: boolean
    data: any[]
    settings: any
  }>()

  defineEmits(['settings'])
</script>
