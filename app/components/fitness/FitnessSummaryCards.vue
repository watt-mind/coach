<template>
  <section class="rounded-xl border border-default bg-default p-4 sm:p-5">
    <h2 class="mb-3 text-base font-semibold text-highlighted">{{ t('summary_training_title') }}</h2>
    <div class="grid grid-cols-3 gap-3">
      <UiStatCard
        flat
        label="FTP"
        :value="ftpData?.summary?.currentFTP || '-'"
        :unit="ftpData?.summary?.currentFTP ? 'W' : undefined"
        :loading="loadingFTP"
      >
        <span v-if="ftpData?.summary?.improvement != null" class="text-muted">
          {{ t('summary_vs_start', { change: signed(ftpData.summary.improvement) }) }}
        </span>
      </UiStatCard>

      <UiStatCard
        flat
        :label="t('summary_fitness_ctl')"
        :value="
          pmcData?.summary?.currentCTL == null ? '-' : formatNumber(pmcData.summary.currentCTL)
        "
        :loading="loadingPMC"
      >
        <span v-if="ctlChange !== 0" class="text-muted">
          {{ t('summary_ctl_change', { change: signed(ctlChange) }) }}
        </span>
      </UiStatCard>

      <UiStatCard
        flat
        :label="t('summary_weekly_tss')"
        :value="currentWeekTss === null ? '-' : formatNumber(currentWeekTss)"
        :loading="loadingPMC"
      >
        <span v-if="avgWeeklyTss !== null" class="text-muted">{{
          t('summary_avg_tss_week', { tss: formatNumber(avgWeeklyTss) })
        }}</span>
      </UiStatCard>
    </div>
    <div v-if="loadFailed" class="mt-3 flex flex-wrap items-center gap-2">
      <p class="text-sm text-muted" role="alert">{{ tPerformance('pmc_load_error') }}</p>
      <UButton size="sm" color="neutral" variant="outline" @click="$emit('retry')">
        {{ $t({ key: 'retry', ns: 'common' }) }}
      </UButton>
    </div>
  </section>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('fitness')
  const { t: tPerformance } = useTranslate('performance')

  defineProps<{
    loadingFTP: boolean
    ftpData: any
    loadingPMC: boolean
    pmcData: any
    ctlChange: number
    currentWeekTss: number | null
    avgWeeklyTss: number | null
    loadFailed?: boolean
  }>()

  defineEmits<{ retry: [] }>()

  const signed = (value: number) => `${value > 0 ? '+' : ''}${formatNumber(value, 1)}`
</script>
