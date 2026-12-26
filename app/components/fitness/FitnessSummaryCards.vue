<template>
  <section class="rounded-xl border border-default bg-default p-4 sm:p-5">
    <h2 class="mb-3 text-base font-semibold text-highlighted">{{ t('summary_training_title') }}</h2>
    <div class="grid grid-cols-3 gap-3">
      <UiStatCard
        flat
        label="eFTP"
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
        :value="formatNumber(currentWeekTss)"
        :loading="loadingPMC"
      >
        <span class="text-muted">{{
          t('summary_avg_tss_week', { tss: formatNumber(avgWeeklyTss) })
        }}</span>
      </UiStatCard>
    </div>
  </section>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('fitness')

  defineProps<{
    loadingFTP: boolean
    ftpData: any
    loadingPMC: boolean
    pmcData: any
    ctlChange: number
    currentWeekTss: number
    avgWeeklyTss: number
  }>()

  const signed = (value: number) => `${value > 0 ? '+' : ''}${formatNumber(value, 1)}`
</script>
