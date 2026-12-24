<template>
  <UCard
    :ui="{
      root: 'rounded-xl ',
      body: 'p-4'
    }"
  >
    <template #header>
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <UIcon name="i-ph-chart-pie-slice-bold" class="size-4 text-primary" />
          <h3 class="text-base font-semibold text-highlighted">
            {{ t('index_volume_distribution') }}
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
    <div v-if="loading" class="h-[200px] flex items-center justify-center">
      <UIcon name="i-ph-circle-notch-bold" class="size-6 animate-spin text-dimmed" />
    </div>
    <div v-else class="h-[200px] flex justify-center">
      <ClientOnly>
        <Doughnut
          :key="`distribution-${settings?.showLabels}`"
          :data="chartData"
          :options="chartOptions"
          :plugins="plugins"
          :height="200"
        />
      </ClientOnly>
    </div>
  </UCard>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  import { Doughnut } from 'vue-chartjs'

  const { t } = useTranslate('workout')

  defineProps<{
    loading: boolean
    chartData: any
    chartOptions: any
    settings: any
    plugins: any[]
  }>()

  defineEmits(['settings'])
</script>
