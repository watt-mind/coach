<template>
  <section class="rounded-xl border border-default bg-default p-4 sm:p-5">
    <div class="mb-2 flex items-center justify-between gap-2">
      <h2>
        <button
          type="button"
          class="group flex items-center gap-1.5 text-left"
          :aria-label="t('power_curve_explain_aria')"
          @click="showExplanation = true"
        >
          <span class="text-base font-semibold text-highlighted">
            {{ t('power_curve_heading') }}
          </span>
          <UIcon name="i-ph-info-bold" class="size-4 text-dimmed group-hover:text-primary" />
        </button>
      </h2>
      <UButton
        :aria-label="$t({ key: 'a11y_settings', ns: 'common' })"
        icon="i-ph-gear-six-bold"
        color="neutral"
        variant="ghost"
        size="xs"
        @click="$emit('settings')"
      />
    </div>
    <PowerCurveChart :days="period" :sport="sport" :tags="tags" :settings="settings" />

    <UModal
      v-model:open="showExplanation"
      :ui="{ content: 'sm:max-w-lg' }"
      :title="t('power_curve_modal_title')"
      :description="t('power_curve_modal_desc')"
    >
      <template #body>
        <div class="space-y-4">
          <p class="text-sm leading-relaxed text-default">
            {{ t('power_curve_explainer_summary') }}
          </p>
          <p class="text-sm leading-relaxed text-default">
            {{ t('power_curve_freshness_intro') }}
            <span class="font-semibold text-info"> {{ t('power_curve_fresh') }}</span>
            (0-30d),
            <span class="font-semibold text-warning"> {{ t('power_curve_aging') }}</span>
            (31-90d),
            <span class="font-semibold text-error"> {{ t('power_curve_stale') }}</span> (90d+).
          </p>
          <div class="rounded-lg bg-primary/10 p-3">
            <p class="text-sm leading-relaxed text-default">{{ t('power_curve_tip') }}</p>
          </div>
        </div>
      </template>
    </UModal>
  </section>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import PowerCurveChart from '~/components/PowerCurveChart.vue'

  const { t } = useTranslate('performance')

  defineProps<{
    settings: any
    period: number | string
    sport?: string
    tags?: string[]
  }>()

  const showExplanation = ref(false)

  defineEmits(['settings'])
</script>
