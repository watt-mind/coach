<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { readWorkoutEnergy } from '~~/shared/workout-energy'

  const props = defineProps<{
    workout: any
    estimate: { key: string; label: string; value: number; unit: string }[] | null
    /** Work the plan asks for, or null when it can't be estimated. */
    plannedKilojoules: number | null
  }>()

  const emit = defineEmits<{ rated: [value: number] }>()

  const { t } = useTranslate('workout')
  const toast = useToast()

  // Below this share of the plan, a difference says nothing about the workout.
  const HARDER_FROM_PERCENT = 10
  const stomachFeel = ref<number | null>(props.workout.customMetrics?.stomachFeel ?? null)

  const energy = computed(() => {
    const used = Number(readWorkoutEnergy(props.workout).kilojoules) || 0
    const planned = props.plannedKilojoules
    if (!used || !planned) return null
    const scale = Math.max(used, planned) * 1.15
    const difference = used - planned
    return {
      used,
      planned,
      difference,
      percent: Math.round((difference / planned) * 100),
      usedWidth: `${(used / scale) * 100}%`,
      plannedPosition: `${(planned / scale) * 100}%`
    }
  })

  const differenceText = computed(() => {
    const difference = energy.value?.difference ?? 0
    if (difference === 0) return t.value('fueling_as_planned')
    return t.value(difference > 0 ? 'fueling_over' : 'fueling_under', {
      value: formatNumber(Math.abs(difference))
    })
  })

  const extraCarbs = computed(() => Math.round(((energy.value?.percent ?? 0) / 15) * 40))

  const savingRating = ref(false)

  async function rateStomach(value: number) {
    if (savingRating.value) return
    savingRating.value = true
    const previous = stomachFeel.value
    stomachFeel.value = value
    try {
      await $fetch<any, string & {}>(`/api/workouts/${props.workout.id}`, {
        method: 'PATCH',
        body: { customMetrics: { stomachFeel: value } }
      })
      emit('rated', value)
      toast.add({ title: t.value('detail_feedback_saved'), color: 'success' })
    } catch (error) {
      console.error('Failed to save stomach feel:', error)
      stomachFeel.value = previous
      toast.add({ title: t.value('detail_save_failed'), color: 'error' })
    } finally {
      savingRating.value = false
    }
  }
</script>

<template>
  <div class="space-y-5">
    <div v-if="estimate">
      <p class="text-sm text-muted">{{ t('fueling_estimated') }}</p>
      <dl class="mt-2 grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-4">
        <div v-for="item in estimate" :key="item.key">
          <dt class="text-sm text-muted">{{ item.label }}</dt>
          <dd class="text-2xl font-semibold tabular-nums text-highlighted">
            {{ formatNumber(item.value)
            }}<span class="ml-1 text-sm font-normal text-muted">{{ item.unit }}</span>
          </dd>
        </div>
      </dl>
    </div>

    <div v-if="energy" class="border-t border-default pt-5">
      <p class="text-base font-medium tabular-nums text-highlighted">{{ differenceText }}</p>
      <div class="relative mt-3 h-2 rounded-full bg-elevated" aria-hidden="true">
        <div class="h-full rounded-full bg-primary" :style="{ width: energy.usedWidth }" />
        <div
          class="absolute -inset-y-1.5 w-0.5 rounded-full bg-inverted"
          :style="{ left: energy.plannedPosition }"
        />
      </div>
      <p class="mt-3 flex flex-wrap justify-between gap-x-4 text-sm tabular-nums text-muted">
        <span class="flex items-center gap-2">
          <span class="size-2 rounded-full bg-primary" />
          {{ t('fueling_used', { value: energy.used }) }}
        </span>
        <span class="flex items-center gap-2">
          <span class="h-3 w-0.5 rounded-full bg-inverted" />
          {{ t('fueling_planned', { value: energy.planned }) }}
        </span>
      </p>
      <p
        v-if="energy.percent >= HARDER_FROM_PERCENT"
        class="mt-3 flex items-start gap-2 text-sm text-default"
      >
        <UIcon name="i-ph-warning-bold" class="mt-0.5 size-4 shrink-0 text-warning" />
        {{ t('nutrition_adjustment_desc', { delta: energy.percent, carbs: extraCarbs }) }}
      </p>
    </div>

    <fieldset class="border-t border-default pt-5">
      <legend class="contents text-sm font-medium text-highlighted">
        {{ t('nutrition_digestion_header') }}
      </legend>
      <div class="mt-3 grid max-w-md grid-cols-5 gap-2">
        <button
          v-for="value in 5"
          :key="value"
          type="button"
          class="flex h-11 items-center justify-center rounded-lg border text-sm font-medium transition-colors"
          :class="
            stomachFeel === value
              ? 'border-primary bg-primary text-inverted'
              : 'border-default text-toned hover:bg-elevated'
          "
          :aria-pressed="stomachFeel === value"
          :disabled="savingRating"
          @click="rateStomach(value)"
        >
          {{ value }}
        </button>
      </div>
      <div class="mt-1 flex max-w-md justify-between text-sm text-muted">
        <span>{{ t('nutrition_digestion_poor') }}</span>
        <span>{{ t('nutrition_digestion_great') }}</span>
      </div>
    </fieldset>
  </div>
</template>
