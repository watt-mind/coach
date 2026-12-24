<template>
  <section class="rounded-xl border border-default bg-default p-4 sm:p-5">
    <div class="mb-2 flex items-center justify-between gap-2">
      <h2 class="text-base font-semibold text-highlighted">{{ t('ftp_evolution_title') }}</h2>
      <div class="flex items-center gap-2">
        <USelect
          v-model="period"
          :aria-label="$t({ key: 'time_period', ns: 'a11y' })"
          :items="periodOptions"
          class="w-36"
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
          @click="$emit('settings')"
        />
      </div>
    </div>

    <FTPEvolutionChart :months="period" :sport="sport" :tags="tags" :settings="settings" />
  </section>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import FTPEvolutionChart from '~/components/FTPEvolutionChart.vue'

  const { t } = useTranslate('performance')

  defineProps<{
    settings: any
    periodOptions: any[]
    sport?: string
    tags?: string[]
  }>()

  const period = defineModel<number | string>('period')

  defineEmits(['settings'])
</script>
