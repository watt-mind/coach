<template>
  <div class="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
    <UiStatCard
      label="eFTP"
      :value="ftpData?.summary?.currentFTP || '-'"
      unit="W"
      icon="i-heroicons-bolt"
      icon-class="text-blue-500"
      :loading="loadingFTP"
    >
      <template v-if="ftpData?.summary?.improvement != null">
        <UIcon
          :name="
            ftpData.summary.improvement >= 0
              ? 'i-heroicons-arrow-trending-up'
              : 'i-heroicons-arrow-trending-down'
          "
          class="size-3"
          :class="ftpData.summary.improvement >= 0 ? 'text-success' : 'text-error'"
        />
        <span :class="ftpData.summary.improvement >= 0 ? 'text-success' : 'text-error'">{{
          t('summary_vs_start', {
            change: `${ftpData.summary.improvement > 0 ? '+' : ''}${ftpData.summary.improvement}`
          })
        }}</span>
      </template>
    </UiStatCard>

    <UiStatCard
      :label="t('summary_fitness_ctl')"
      :value="pmcData?.summary?.currentCTL?.toFixed(0) || '-'"
      unit="CTL"
      icon="i-heroicons-sparkles"
      icon-class="text-purple-500"
      :loading="loadingPMC"
    >
      <template v-if="ctlChange !== 0">
        <UIcon
          :name="
            ctlChange > 0 ? 'i-heroicons-arrow-trending-up' : 'i-heroicons-arrow-trending-down'
          "
          class="size-3"
          :class="ctlChange > 0 ? 'text-success' : 'text-error'"
        />
        <span :class="ctlChange > 0 ? 'text-success' : 'text-error'">{{
          t('summary_ctl_change', { change: `${ctlChange > 0 ? '+' : ''}${ctlChange.toFixed(1)}` })
        }}</span>
      </template>
    </UiStatCard>

    <UiStatCard
      :label="t('summary_weekly_tss')"
      :value="Math.round(currentWeekTss)"
      :unit="`/ ${Math.round(avgWeeklyTss)}`"
      icon="i-heroicons-chart-bar"
      icon-class="text-emerald-500"
      :loading="loadingZones"
    >
      <span class="text-muted">{{
        t('summary_avg_tss_week', { tss: Math.round(avgWeeklyTss) })
      }}</span>
    </UiStatCard>

    <UiStatCard
      :label="t('summary_hrv_avg')"
      :value="avgHRV !== null ? avgHRV.toFixed(0) : '-'"
      unit="ms"
      icon="i-heroicons-heart"
      icon-class="text-amber-500"
      :loading="loading"
    >
      <template v-if="hrvTrend !== 0">
        <UIcon
          :name="hrvTrend > 0 ? 'i-heroicons-arrow-trending-up' : 'i-heroicons-arrow-trending-down'"
          class="size-3"
          :class="hrvTrend > 0 ? 'text-success' : 'text-error'"
        />
        <span :class="hrvTrend > 0 ? 'text-success' : 'text-error'">{{
          t('summary_vs_baseline', { change: `${hrvTrend > 0 ? '+' : ''}${hrvTrend.toFixed(1)}` })
        }}</span>
      </template>
    </UiStatCard>
  </div>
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
    loadingZones: boolean
    currentWeekTss: number
    avgWeeklyTss: number
    loading: boolean
    avgHRV: number | null
    hrvTrend: number
  }>()
</script>
