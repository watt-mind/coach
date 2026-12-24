<template>
  <UCard
    :ui="{
      root: 'rounded-none sm:rounded-lg shadow-none sm:shadow',
      body: 'p-4 sm:p-6'
    }"
  >
    <template #header>
      <div class="flex items-start justify-between gap-3">
        <h3 class="text-base font-semibold text-highlighted">
          {{ t('card_training_load_30d') }}
        </h3>
        <div class="flex items-center gap-2">
          <div
            class="rounded border border-default px-2 py-1 text-2xs font-semibold whitespace-nowrap text-toned"
          >
            {{ t('card_load_value', { value: stats.current }) }}
          </div>
          <div
            class="rounded border border-default px-2 py-1 text-2xs font-semibold whitespace-nowrap text-toned"
          >
            {{ stats.deltaLabel }}
          </div>
          <UButton
            :aria-label="$t({ key: 'a11y_settings', ns: 'common' })"
            icon="i-heroicons-cog-6-tooth"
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
      </div>
    </template>
    <div v-if="loading" class="h-[200px] flex items-center justify-center">
      <USkeleton class="h-full w-full" />
    </div>
    <div v-else class="h-[200px]">
      <ClientOnly>
        <component
          :is="settings?.type === 'line' ? Line : Bar"
          :key="`training-load-${settings?.type}-${settings?.yScale}`"
          :data="chartData"
          :options="chartOptions"
          :plugins="[ChartDataLabels]"
          :height="200"
        />
      </ClientOnly>
    </div>
  </UCard>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  import { Bar, Line } from 'vue-chartjs'
  import { ChartDataLabels } from '~/utils/chart-data-labels'

  const { t } = useTranslate('workout')

  const props = defineProps<{
    loading: boolean
    chartData: any
    chartOptions: any
    settings: any
    stats: {
      current: number
      deltaLabel: string
    }
  }>()

  defineEmits(['settings'])
</script>
