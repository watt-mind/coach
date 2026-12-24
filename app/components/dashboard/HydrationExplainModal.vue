<template>
  <UModal
    v-model:open="isOpen"
    :ui="{ content: 'sm:max-w-md' }"
    :title="t('hydration_modal_title')"
    :description="t('hydration_modal_description')"
  >
    <template #content>
      <div class="p-6 space-y-6">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <UIcon name="i-tabler-droplet" class="w-6 h-6 text-blue-500" />
            <h3 class="text-lg font-black uppercase tracking-tight text-gray-900 dark:text-white">
              {{ t('hydration_modal_title') }}
            </h3>
          </div>
          <div class="text-right">
            <div class="text-2xl font-black text-blue-500">{{ actualLiters.toFixed(1) }}L</div>
            <div class="text-[10px] font-bold uppercase text-gray-400">
              {{ t('hydration_modal_logged') }}
            </div>
          </div>
        </div>

        <div
          class="bg-gray-50 dark:bg-gray-900/50 p-4 rounded-xl border border-gray-100 dark:border-gray-800"
        >
          <div class="flex justify-between items-center mb-1">
            <span class="text-xs font-bold text-gray-400 uppercase tracking-widest">{{
              t('hydration_modal_daily_target')
            }}</span>
            <span class="text-sm font-black text-gray-900 dark:text-white"
              >{{ targetLiters.toFixed(1) }}L</span
            >
          </div>
          <div class="h-1.5 w-full bg-gray-200 dark:bg-gray-800 rounded-full overflow-hidden mt-2">
            <div
              class="h-full bg-blue-500 rounded-full"
              :style="{ width: `${Math.min(progressPercent, 100)}%` }"
            />
          </div>
        </div>

        <div class="space-y-4">
          <h4
            class="text-[10px] font-black uppercase text-gray-400 tracking-widest flex items-center gap-1"
          >
            <UIcon name="i-heroicons-cpu-chip" class="w-3.5 h-3.5" />
            {{ t('hydration_modal_logic') }}
          </h4>

          <div
            v-for="item in breakdown"
            :key="item.label"
            class="flex items-start justify-between py-2 border-b border-gray-100 dark:border-gray-800 last:border-0"
          >
            <div class="space-y-0.5">
              <div class="text-sm font-bold text-gray-700 dark:text-gray-200">{{ item.label }}</div>
              <div class="text-[10px] text-gray-400 font-medium leading-tight max-w-[220px]">
                {{ item.description }}
              </div>
            </div>
            <div class="text-sm font-black text-gray-900 dark:text-white whitespace-nowrap">
              {{ item.value }}
            </div>
          </div>
        </div>

        <div
          class="bg-primary-50 dark:bg-primary-950/20 p-4 rounded-xl border border-primary-100 dark:border-primary-900"
        >
          <p
            class="text-sm font-bold text-primary-700 dark:text-primary-300 flex items-center gap-2"
          >
            <UIcon name="i-heroicons-light-bulb" class="w-4 h-4" />
            {{ t('hydration_modal_insight') }}
          </p>
          <p class="text-xs text-primary-600 dark:text-primary-400 mt-1 leading-relaxed italic">
            {{ coachTip }}
          </p>
        </div>

        <UButton
          color="neutral"
          variant="soft"
          block
          class="font-bold uppercase tracking-tight text-xs"
          @click="
            () => {
              isOpen = false
            }
          "
        >
          {{ t('common_close') }}
        </UButton>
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
        value: `+${(baseHydrationMl / 1000).toFixed(1)}L`
      }
    ]

    if (workoutReplacementMl.value > 0) {
      items.push({
        label: t.value('hydration_modal_replacement'),
        description:
          sweatRateSource.value === 'manual'
            ? t.value('hydration_modal_replacement_manual')
            : t.value('hydration_modal_replacement_estimated'),
        value: `+${(workoutReplacementMl.value / 1000).toFixed(1)}L`
      })
    }

    if (impliedSweatRate.value != null) {
      items.push({
        label: t.value('hydration_modal_sweat_rate'),
        description: t.value('hydration_modal_sweat_rate_desc', {
          hours: workoutDurationHours.value.toFixed(1)
        }),
        value: `${impliedSweatRate.value.toFixed(2)} L/hr`
      })
    }

    items.push({
      label: t.value('hydration_modal_intake'),
      description: t.value('hydration_modal_intake_desc'),
      value: `${actualLiters.value.toFixed(1)}L`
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
