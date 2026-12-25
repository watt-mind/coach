<template>
  <UModal
    v-model:open="isOpen"
    :ui="{ content: 'sm:max-w-md' }"
    :title="t('hydration_modal_title')"
    :description="t('hydration_modal_description')"
  >
    <template #body>
      <div class="space-y-4">
        <div>
          <p class="text-3xl font-semibold tabular-nums text-highlighted">
            {{ formatNumber(actualLiters, 1) }} L
          </p>
          <p class="text-xs font-medium text-muted">{{ t('hydration_modal_logged') }}</p>
          <div class="mt-3 flex items-center justify-between text-sm">
            <span class="text-muted">{{ t('hydration_modal_daily_target') }}</span>
            <span class="font-semibold text-highlighted"
              >{{ formatNumber(targetLiters, 1) }} L</span
            >
          </div>
          <div class="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-accented">
            <div
              class="h-full rounded-full bg-data-blue"
              :style="{ width: `${Math.min(progressPercent, 100)}%` }"
            />
          </div>
        </div>

        <div class="divide-y divide-default">
          <div
            v-for="item in breakdown"
            :key="item.label"
            class="flex items-start justify-between gap-3 py-3"
          >
            <div class="min-w-0">
              <p class="text-sm font-semibold text-default">{{ item.label }}</p>
              <p class="text-xs text-muted">{{ item.description }}</p>
            </div>
            <p class="whitespace-nowrap text-sm font-semibold text-highlighted">{{ item.value }}</p>
          </div>
        </div>

        <div class="rounded-lg bg-primary/10 p-3">
          <p class="text-xs font-semibold text-primary">{{ t('hydration_modal_insight') }}</p>
          <p class="mt-1 text-sm leading-relaxed text-default">{{ coachTip }}</p>
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('dashboard')
  const props = defineProps<{
    modelValue: boolean
    nutrition: any
    settings?: any
  }>()

  const emit = defineEmits<{
    'update:modelValue': [value: boolean]
  }>()

  const isOpen = computed({
    get: () => props.modelValue,
    set: (val) => emit('update:modelValue', val)
  })

  const actualMl = computed(() => props.nutrition?.waterMl || 0)
  const targetMl = computed(() => props.nutrition?.fuelingPlan?.dailyTotals?.fluid || 2000)
  const actualLiters = computed(() => actualMl.value / 1000)
  const targetLiters = computed(() => targetMl.value / 1000)
  const progressPercent = computed(() =>
    targetMl.value > 0 ? (actualMl.value / targetMl.value) * 100 : 0
  )

  const intraWindows = computed(
    () =>
      (props.nutrition?.fuelingPlan?.windows || []).filter(
        (w: any) => w.type === 'INTRA_WORKOUT'
      ) as any[]
  )

  /**
   * Prefer the training time the plan reports. Summing intra-workout windows under-counts, because
   * sessions that need no in-session carbohydrate (a gym hour, an easy short run) produce no intra
   * window at all — their sweat loss still counts toward the day's fluid target.
   */
  const workoutDurationHours = computed(() => {
    const fromPlan = Number(props.nutrition?.fuelingPlan?.dailyTotals?.trainingHours)
    if (Number.isFinite(fromPlan) && fromPlan > 0) return fromPlan

    return intraWindows.value.reduce((sum: number, w: any) => {
      const start = new Date(w.startTime)
      const end = new Date(w.endTime)
      const hrs = Math.max(0, (end.getTime() - start.getTime()) / 3600000)
      return sum + hrs
    }, 0)
  })

  const baseHydrationMl = 2000
  const workoutReplacementMl = computed(() => Math.max(0, targetMl.value - baseHydrationMl))
  const impliedSweatRate = computed(() => {
    if (workoutDurationHours.value <= 0) return null
    return workoutReplacementMl.value / 1000 / workoutDurationHours.value
  })

  const sweatRateSource = computed(() => {
    const configured = props.settings?.sweatRate
    if (typeof configured === 'number' && configured > 0) return 'manual'
    const notes = props.nutrition?.fuelingPlan?.notes || []
    const hasEstimatedNote = notes.some(
      (n: string) => typeof n === 'string' && n.toLowerCase().includes('estimated sweat rate')
    )
    return hasEstimatedNote ? 'estimated lookup' : 'default estimate'
  })

  const breakdown = computed(() => {
    const items = [
      {
        label: t.value('hydration_modal_baseline'),
        description: t.value('hydration_modal_baseline_desc'),
        value: `+${formatNumber(baseHydrationMl / 1000, 1)} L`
      }
    ]

    if (workoutReplacementMl.value > 0) {
      items.push({
        label: t.value('hydration_modal_replacement'),
        description:
          sweatRateSource.value === 'manual'
            ? t.value('hydration_modal_replacement_manual')
            : t.value('hydration_modal_replacement_estimated'),
        value: `+${formatNumber(workoutReplacementMl.value / 1000, 1)} L`
      })
    }

    if (impliedSweatRate.value != null) {
      items.push({
        label: t.value('hydration_modal_sweat_rate'),
        description: t.value('hydration_modal_sweat_rate_desc', {
          hours: formatNumber(workoutDurationHours.value, 1)
        }),
        value: `${formatNumber(impliedSweatRate.value, 2)} L/h`
      })
    }

    items.push({
      label: t.value('hydration_modal_intake'),
      description: t.value('hydration_modal_intake_desc'),
      value: `${formatNumber(actualLiters.value, 1)} L`
    })

    return items
  })

  const coachTip = computed(() => {
    if (progressPercent.value < 50) {
      return t.value('hydration_modal_tip_behind')
    }
    if (progressPercent.value > 110) {
      return t.value('hydration_modal_tip_ahead')
    }
    return t.value('hydration_modal_tip_on_track')
  })
</script>
