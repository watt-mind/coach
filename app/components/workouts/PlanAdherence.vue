<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import PlanComparison from '~/components/workouts/detail/PlanComparison.vue'
  import { planMatchKey } from '~/utils/plan-adherence'

  defineProps<{
    adherence: any | null
    plannedWorkout: { title: string }
  }>()

  const { t } = useTranslate('workout')
  const { timezone } = useFormat()
  const { formatLocalizedDate } = useLocalizedDate()
  const formatDay = (date: string | Date) =>
    formatLocalizedDate(date, { month: 'short', day: 'numeric', timeZone: timezone.value })
</script>

<template>
  <section class="rounded-xl border border-default bg-default p-4 sm:p-5">
    <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div class="min-w-0">
        <h2 class="text-base font-semibold text-highlighted">{{ t('adherence_title') }}</h2>
        <p class="text-sm text-muted">{{ plannedWorkout.title }}</p>
      </div>
      <p v-if="adherence?.overallScore != null" class="flex items-baseline gap-2">
        <span class="text-2xl font-semibold tabular-nums text-highlighted"
          >{{ adherence.overallScore }}%</span
        >
        <span class="text-sm text-muted">{{ t(planMatchKey(adherence.overallScore)) }}</span>
      </p>
      <p v-else class="text-sm text-muted">{{ t('adherence_pending') }}</p>
    </div>

    <template v-if="adherence">
      <PlanComparison :adherence="adherence" class="mt-5 border-t border-default pt-5" />
      <p v-if="adherence.analyzedAt" class="mt-5 text-xs text-muted">
        {{ t('adherence_synced', { date: formatDay(adherence.analyzedAt) }) }}
      </p>
    </template>
  </section>
</template>
