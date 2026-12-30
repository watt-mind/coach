<template>
  <div v-bind="attrs" class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <p class="text-sm text-muted">
        {{ fuelingPlan.notes?.[0] || t('prep_default_note') }}
      </p>

      <div class="flex items-center gap-2">
        <USelectMenu
          v-if="canEditStrategy"
          :aria-label="$t({ key: 'fueling_strategy', ns: 'a11y' })"
          :model-value="selectedStrategy"
          :items="fuelingStrategies"
          value-key="value"
          size="xs"
          :loading="updatingStrategy"
          class="min-w-[132px]"
          :ui="{
            base: 'text-xs font-semibold'
          }"
          @update:model-value="onStrategyChange"
        />

        <UButton
          v-if="fuelState > 0"
          color="neutral"
          variant="ghost"
          size="xs"
          @click="
            () => {
              showFuelStateModal = true
            }
          "
        >
          {{ t('why_fuel_state', { state: fuelState }) }}
        </UButton>

        <!-- Gut Training Badge -->
        <UBadge v-if="isGutSession" color="primary" variant="soft">
          {{ t('gut_session') }}
        </UBadge>
      </div>
    </div>

    <!-- Only workouts with a fuelling window during the session have these targets -->
    <div v-if="hasFluidTargets" class="grid grid-cols-2 gap-4">
      <div class="">
        <div class="text-xs font-medium text-muted mb-1">
          {{ t('target_fluid') }}
        </div>
        <div class="text-xl font-semibold text-highlighted">
          {{ formatNumber(intraWindow?.targetFluid / 1000, 1) }} L
        </div>
      </div>
      <div class="">
        <div class="text-xs font-medium text-muted mb-1">
          {{ t('target_sodium') }}
        </div>
        <div class="text-xl font-semibold text-highlighted">
          {{ intraWindow?.targetSodium ?? 0 }} mg
        </div>
      </div>
    </div>

    <!-- Intra-Workout Script -->
    <div v-if="intraWindow?.targetCarbs > 0" class="space-y-2 border-t border-default pt-4">
      <div class="flex items-center justify-between">
        <div class="text-xs font-medium text-muted flex items-center gap-1">
          <UIcon name="i-ph-list-bullets-bold" class="w-4 h-4" />
          {{ t('intra_script_total', { grams: intraWindow.targetCarbs }) }}
        </div>
        <UBadge
          v-if="strategyLabel"
          variant="soft"
          color="primary"
          size="xs"
          class="font-semibold text-2xs"
        >
          {{ strategyLabel }}
        </UBadge>
      </div>
      <div class="text-sm text-toned leading-relaxed">
        {{ intraWindow.description }}
      </div>

      <!-- Supplement Checklist -->
      <div v-if="intraWindow.supplements?.length" class="flex flex-wrap gap-2 pt-1">
        <div
          v-for="supp in intraWindow.supplements"
          :key="supp"
          class="flex items-center gap-1.5 px-2 py-1 bg-muted rounded text-xs font-medium text-default"
        >
          <UIcon name="i-ph-plus-circle-bold" class="w-3.5 h-3.5" />
          {{ supp }}
        </div>
      </div>
    </div>

    <!-- Pre & Post Workout Targets -->
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-default pt-4">
      <!-- Pre-Workout -->
      <div v-if="preWindow" class="space-y-2">
        <div class="text-xs font-medium text-muted flex items-center gap-1">
          <UIcon name="i-ph-sun-bold" class="w-3.5 h-3.5" />
          {{ t('pre_target') }}
        </div>
        <div class="flex items-center gap-4">
          <span class="text-sm font-semibold text-highlighted">{{
            t('prep_carbs', { grams: preWindow.targetCarbs })
          }}</span>
          <span class="text-sm font-semibold text-highlighted">{{
            t('prep_protein', { grams: preWindow.targetProtein })
          }}</span>
        </div>
      </div>

      <!-- Post-Workout -->
      <div v-if="postWindow" class="space-y-2">
        <div class="text-xs font-medium text-muted flex items-center gap-1">
          <UIcon name="i-ph-battery-charging-bold" class="w-3.5 h-3.5" />
          {{ t('window_post') }}
        </div>
        <div class="flex items-center gap-4">
          <span class="text-sm font-semibold text-highlighted">{{
            t('prep_carbs', { grams: postWindow.targetCarbs })
          }}</span>
          <span class="text-sm font-semibold text-highlighted">{{
            t('prep_protein', { grams: postWindow.targetProtein })
          }}</span>
        </div>
      </div>
    </div>
  </div>

  <UModal
    v-model:open="showFuelStateModal"
    :ui="{
      content: 'sm:max-w-lg z-[9999]',
      overlay: 'z-[9998]'
    }"
    :title="t('breakdown_heading', { state: fuelState })"
    :description="t('breakdown_desc')"
  >
    <template #body>
      <div class="space-y-4">
        <p class="text-3xl font-semibold text-highlighted">{{ stateLabel }}</p>

        <div class="divide-y divide-default">
          <div class="flex items-start justify-between gap-3 py-3">
            <div class="min-w-0">
              <p class="text-sm font-semibold text-default">{{ t('workout_intensity') }}</p>
              <p class="text-xs text-muted">{{ t('intensity_desc') }}</p>
            </div>
            <p class="whitespace-pre-line text-right text-sm font-semibold text-highlighted">
              IF {{ intensityDisplay }}
            </p>
          </div>
          <div class="flex items-start justify-between gap-3 py-3">
            <div class="min-w-0">
              <p class="text-sm font-semibold text-default">{{ t('your_thresholds') }}</p>
              <p class="text-xs text-muted">{{ t('thresholds_desc') }}</p>
            </div>
            <p class="whitespace-pre-line text-right text-sm font-semibold text-highlighted">
              {{ thresholdsDisplay }}
            </p>
          </div>
          <div class="flex items-start justify-between gap-3 py-3">
            <div class="min-w-0">
              <p class="text-sm font-semibold text-default">{{ t('selected_rule') }}</p>
              <p class="text-xs text-muted">
                {{
                  dayRule?.basis === 'volume'
                    ? t('selected_rule_volume_desc')
                    : t('selected_rule_desc')
                }}
              </p>
            </div>
            <p class="whitespace-pre-line text-right text-sm font-semibold text-highlighted">
              {{ selectedRule }}
            </p>
          </div>
          <div class="flex items-start justify-between gap-3 py-3">
            <div class="min-w-0">
              <p class="text-sm font-semibold text-default">{{ t('workout_context') }}</p>
              <p class="text-xs text-muted">{{ t('workout_context_desc') }}</p>
            </div>
            <p class="whitespace-pre-line text-right text-sm font-semibold text-highlighted">
              {{ workoutContextDisplay }}
            </p>
          </div>
          <div class="flex items-start justify-between gap-3 py-3">
            <div class="min-w-0">
              <p class="text-sm font-semibold text-default">{{ t('intra_target') }}</p>
              <p class="text-xs text-muted">{{ t('intra_target_desc') }}</p>
            </div>
            <p class="whitespace-pre-line text-right text-sm font-semibold text-highlighted">
              {{ intraTargetDisplay }}
            </p>
          </div>
        </div>

        <div class="rounded-lg bg-primary/10 p-3">
          <p class="text-xs font-semibold text-primary">{{ t('what_to_change') }}</p>
          <p class="mt-1 text-sm leading-relaxed text-default">{{ t('what_to_change_desc') }}</p>
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('nutrition')
  defineOptions({
    inheritAttrs: false
  })

  const attrs = useAttrs()

  const props = defineProps<{
    fuelingPlan: any
    fuelState: number
    isGutTraining?: boolean
    workoutIntensity?: number
    durationSec?: number
    strategyOverride?: string | null
    nutritionSettings?: any
    canEditStrategy?: boolean
    updatingStrategy?: boolean
  }>()

  const emit = defineEmits<{
    'change-fueling-strategy': [value: string]
  }>()

  const showFuelStateModal = ref(false)

  const fuelingStrategies = computed(() => [
    { label: t.value('strategy_standard'), value: 'STANDARD' },
    { label: t.value('strategy_train_low'), value: 'TRAIN_LOW' },
    { label: t.value('strategy_high_carb'), value: 'HIGH_CARB' }
  ])

  const selectedStrategy = computed(() => props.strategyOverride || 'STANDARD')

  function onStrategyChange(value: string | { value?: string } | null) {
    const nextValue =
      typeof value === 'string'
        ? value
        : value && typeof value.value === 'string'
          ? value.value
          : ''
    if (!nextValue || nextValue === selectedStrategy.value) return
    emit('change-fueling-strategy', nextValue)
  }

  const intraWindow = computed(() =>
    props.fuelingPlan?.windows?.find((w: any) => w.type === 'INTRA_WORKOUT')
  )
  const hasFluidTargets = computed(() => Number.isFinite(intraWindow.value?.targetFluid))
  const preWindow = computed(() =>
    props.fuelingPlan?.windows?.find((w: any) => w.type === 'PRE_WORKOUT')
  )
  const postWindow = computed(() =>
    props.fuelingPlan?.windows?.find((w: any) => w.type === 'POST_WORKOUT')
  )

  // The fuel state is that of the day. Gut training is meant for this session and needs food in it.
  const isGutSession = computed(
    () => Boolean(props.isGutTraining) && intraWindow.value?.targetCarbs > 0
  )

  const strategyLabel = computed(() => {
    if (isGutSession.value) return t.value('gut_training_active')
    if (props.fuelState === 3) return t.value('state_performance')
    if (props.fuelState === 2) return t.value('steady_fueling')
    if (props.fuelState === 1) return t.value('low_intensity')
    return null
  })

  const stateLabel = computed(() => {
    if (props.fuelState === 3) return t.value('state_performance')
    if (props.fuelState === 2) return t.value('state_steady')
    return t.value('state_eco')
  })

  const resolvedSettings = computed(() => ({
    fuelState1Trigger: Number(props.nutritionSettings?.fuelState1Trigger ?? 0.7),
    fuelState2Trigger: Number(props.nutritionSettings?.fuelState2Trigger ?? 0.85)
  }))

  const resolvedIntensity = computed(() => {
    const fromWorkout = Number(props.workoutIntensity ?? NaN)
    if (Number.isFinite(fromWorkout) && fromWorkout > 0) return fromWorkout

    const desc = String(intraWindow.value?.description || '')
    const maybeState = desc.match(/Fuel State\s+(\d)/i)?.[1]
    if (maybeState === '3') return resolvedSettings.value.fuelState2Trigger + 0.01
    if (maybeState === '2')
      return (
        (resolvedSettings.value.fuelState1Trigger + resolvedSettings.value.fuelState2Trigger) / 2
      )
    return Math.max(0.01, resolvedSettings.value.fuelState1Trigger - 0.01)
  })

  const intensityDisplay = computed(() => formatNumber(resolvedIntensity.value, 2))

  const thresholdsDisplay = computed(
    () =>
      `S1<${formatNumber(resolvedSettings.value.fuelState1Trigger, 2)}\nS2<${formatNumber(resolvedSettings.value.fuelState2Trigger, 2)}\nS3>${formatNumber(resolvedSettings.value.fuelState2Trigger, 2)}`
  )

  // The state belongs to the whole day, so what decided it comes with the plan of the day.
  const dayRule = computed(() => props.fuelingPlan?.dailyTotals?.fuelStateRule)

  const selectedRule = computed(() => {
    if (dayRule.value?.basis === 'volume') {
      return t.value('rule_volume', {
        hours: formatNumber(dayRule.value.value, 1),
        state: props.fuelState
      })
    }
    const intensity = dayRule.value?.value ?? resolvedIntensity.value
    const s1 = resolvedSettings.value.fuelState1Trigger
    const s2 = resolvedSettings.value.fuelState2Trigger
    if (intensity > s2)
      return t.value('rule_state3', {
        intensity: formatNumber(intensity, 2),
        s2: formatNumber(s2, 2)
      })
    if (intensity > s1)
      return t.value('rule_state2', {
        intensity: formatNumber(intensity, 2),
        s1: formatNumber(s1, 2),
        s2: formatNumber(s2, 2)
      })
    return t.value('rule_state1', {
      intensity: formatNumber(intensity, 2),
      s1: formatNumber(s1, 2)
    })
  })

  const workoutContextDisplay = computed(() => {
    const hours = Math.max(0, Number(props.durationSec || 0) / 3600)
    const durationLabel = `${formatNumber(hours, 1)} h`
    const strategy = props.strategyOverride
      ? String(props.strategyOverride).replaceAll('_', ' ')
      : 'STANDARD'
    return `${durationLabel} • ${strategy}`
  })

  const intraTargetDisplay = computed(() => {
    const carbs = Math.round(Number(intraWindow.value?.targetCarbs || 0))
    const fluid = Math.round(Number(intraWindow.value?.targetFluid || 0))
    const sodium = Math.round(Number(intraWindow.value?.targetSodium || 0))
    return `${formatNumber(carbs)} g • ${formatNumber(fluid)} ml • ${formatNumber(sodium)} mg`
  })
</script>
