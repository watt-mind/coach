<template>
  <UCard
    :ui="{
      root: 'rounded-xl'
    }"
  >
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-base font-semibold text-highlighted">{{ t('settings_modal_pmc') }}</h2>
        <div class="flex w-full items-center gap-2 sm:w-auto">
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

    <PMCChart :days="period" :settings="settings" />
  </UCard>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import PMCChart from '~/components/PMCChart.vue'

  const { t } = useTranslate('performance')

  defineProps<{
    settings: any
    periodOptions: any[]
  }>()

  const period = defineModel<number | string>('period')

  defineEmits(['settings'])
</script>
