<template>
  <UCard
    :ui="{
      root: 'rounded-xl ',
      body: 'p-4 sm:p-6'
    }"
  >
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-base font-semibold text-highlighted">
          {{ t('settings_modal_efficiency') }}
        </h2>
        <div class="flex w-full items-center gap-2 sm:w-auto">
          <USelectMenu
            v-model="scope"
            :items="scopeOptions"
            value-key="value"
            label-key="label"
            class="min-w-0 flex-1 sm:w-52 sm:flex-none"
            size="xs"
            color="neutral"
            variant="outline"
          />
          <USelect
            v-model="period"
            :items="periodOptions"
            class="min-w-0 flex-1 sm:w-36 sm:flex-none"
            size="xs"
            color="neutral"
            variant="outline"
          />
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
      </div>
    </template>
    <EfficiencyTrendChart :days="period" :sport="sport" :tags="tags" :settings="settings" />
  </UCard>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import EfficiencyTrendChart from '~/components/EfficiencyTrendChart.vue'

  const { t } = useTranslate('performance')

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
