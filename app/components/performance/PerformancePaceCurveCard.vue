<template>
  <section class="rounded-xl border border-default bg-default p-4 sm:p-5">
    <h2 class="mb-2">
      <button
        type="button"
        class="group flex items-center gap-1.5 text-left"
        :aria-label="t('pace_curve_explain_aria')"
        @click="showExplanation = true"
      >
        <span class="text-base font-semibold text-highlighted">{{ t('pace_curve_heading') }}</span>
        <UIcon name="i-ph-info-bold" class="size-4 text-dimmed group-hover:text-primary" />
      </button>
    </h2>
    <PaceCurveChart :days="period" :sport="sport" :tags="tags" />

    <UModal
      v-model:open="showExplanation"
      :ui="{ content: 'sm:max-w-lg' }"
      :title="t('pace_curve_heading')"
      :description="t('pace_curve_summary')"
    >
      <template #body>
        <div class="space-y-4">
          <p class="text-sm leading-relaxed text-default">
            {{ t('pace_curve_freshness_intro') }}
            <span class="font-semibold text-info"> {{ t('power_curve_fresh') }}</span>
            (0-30d),
            <span class="font-semibold text-warning"> {{ t('power_curve_aging') }}</span>
            (31-90d),
            <span class="font-semibold text-error"> {{ t('power_curve_stale') }}</span> (90d+).
          </p>
          <div class="rounded-lg bg-primary/10 p-3">
            <p class="text-sm leading-relaxed text-default">{{ t('pace_curve_tip') }}</p>
          </div>
        </div>
      </template>
    </UModal>
  </section>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import PaceCurveChart from '~/components/performance/PaceCurveChart.vue'

  const { t } = useTranslate('performance')

  defineProps<{
    period: number | string
    sport?: string
    tags?: string[]
  }>()

  const showExplanation = ref(false)
</script>
