<template>
  <UCard
    :ui="{
      root: 'rounded-none sm:rounded-lg shadow-none sm:shadow',
      body: 'p-4 sm:p-6'
    }"
  >
    <template #header>
      <div class="flex items-center justify-between">
        <h2 class="text-base font-black uppercase tracking-widest text-gray-400">
          Aerobic Efficiency Trend
        </h2>
        <div class="flex gap-2">
          <USelectMenu
            v-model="scope"
            :items="scopeOptions"
            value-key="value"
            label-key="label"
            class="w-40 sm:w-52"
            size="xs"
            color="neutral"
            variant="outline"
          />
          <USelect
            v-model="period"
            :items="periodOptions"
            class="w-32 sm:w-36"
            size="xs"
            color="neutral"
            variant="outline"
          />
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
    <EfficiencyTrendChart :days="period" :sport="sport" :tags="tags" :settings="settings" />
  </UCard>
</template>

<script setup lang="ts">
  import EfficiencyTrendChart from '~/components/EfficiencyTrendChart.vue'

  defineProps<{
    settings: any
    scopeOptions: any[]
    periodOptions: any[]
    sport?: string
    tags?: string[]
  }>()

  const scope = defineModel<string>('scope')
  const period = defineModel<number | string>('period')

  defineEmits(['settings'])
</script>
