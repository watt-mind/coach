<template>
  <div>
    <div class="flex items-center justify-between gap-2">
      <h3 class="text-sm font-semibold text-highlighted">{{ title }}</h3>
      <UButton
        :aria-label="$t({ key: 'a11y_settings', ns: 'common' })"
        icon="i-ph-gear-six-bold"
        color="neutral"
        variant="ghost"
        size="xs"
        @click="$emit('settings')"
      />
    </div>
    <div class="h-[300px]">
      <ClientOnly>
        <TrendChart :data="data" :type="type" :settings="settings" :plugins="[ChartDataLabels]" />
      </ClientOnly>
    </div>
  </div>
</template>

<script setup lang="ts">
  import TrendChart from '~/components/TrendChart.vue'
  import ChartDataLabels from 'chartjs-plugin-datalabels'

  defineProps<{
    title: string
    data: any[]
    type: 'workout' | 'nutrition'
    settings: any
  }>()

  defineEmits(['settings'])
</script>
