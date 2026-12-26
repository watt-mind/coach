<template>
  <div class="space-y-1">
    <div class="bg-default p-2 rounded hover:bg-muted transition-colors group relative">
      <!-- Desktop Layout -->
      <div
        class="hidden sm:grid items-start gap-4 grid-cols-[32px_1fr_48px_70px_80px_150px_70px_32px]"
      >
        <!-- Col 0: Drag Handle -->
        <div
          class="flex items-center justify-center cursor-grab active:cursor-grabbing text-dimmed hover:text-muted drag-handle pt-1"
        >
          <UIcon name="i-ph-dots-six-bold" class="w-4 h-4" />
        </div>

        <!-- Col 1: Combined Content (Dot, Name, Type) -->
        <div class="min-w-0 space-y-1" :style="indentStyle">
          <div class="flex items-center gap-2">
            <!-- Dot -->
            <div
              class="w-3 h-3 rounded-full flex-shrink-0"
              :style="{ backgroundColor: stepColor }"
            />
            <!-- Name -->
            <UInput
              v-model="localName"
              :aria-label="t('steps_name_placeholder')"
              :placeholder="t('steps_name_placeholder')"
              size="xs"
              variant="none"
              class="p-0 font-semibold hover:bg-elevated rounded transition-colors focus:bg-default flex-1"
              :ui="{ base: 'px-1 py-0.5' }"
              @update:model-value="emitUpdate"
            />
          </div>
          <!-- Type & Reps -->
          <div class="flex items-center gap-1.5">
            <UiReorderButtons
              :index="index"
              :length="count"
              :label="localName || t('steps_name_placeholder')"
              @move="$emit('move', $event)"
            />
            <USelect
              v-model="localType"
              :aria-label="`${localName || t('steps_name_placeholder')}: ${$t({ key: 'step_type', ns: 'a11y' })}`"
              :items="typeOptions"
              size="xs"
              variant="none"
              class="p-0 text-muted text-xs font-medium w-20"
              :ui="{ base: 'px-0 py-0' }"
              @update:model-value="emitUpdate"
            />
            <div v-if="hasNestedSteps" class="flex items-center gap-1">
              <span class="text-xs text-muted font-medium">x</span>
              <UInput
                v-model.number="localReps"
                :aria-label="`${localName || t('steps_name_placeholder')}: ${t('strength_col_reps')}`"
                type="number"
                size="xs"
                variant="none"
                class="w-14 p-0 font-semibold text-primary text-2xs"
                :ui="{ base: 'px-0 py-0' }"
                @update:model-value="emitUpdate"
              />
            </div>
          </div>
        </div>

        <!-- Col 2: Zone -->
        <div class="text-center text-sm font-semibold text-muted tabular-nums pt-0.5">
          <template v-if="!hasNestedSteps">{{ zoneName }}</template>
        </div>

        <!-- Col 3: Cadence -->
        <div class="text-center pt-0.5">
          <div v-if="!hasNestedSteps" class="flex items-center justify-center gap-0.5">
            <UInput
              v-model.number="localCadence"
              :aria-label="`${localName || t('steps_name_placeholder')}: ${$t({ key: 'detail_cadence', ns: 'workout' })}`"
              type="number"
              size="xs"
              variant="none"
              placeholder="--"
              class="w-12 p-0 text-info font-semibold text-center text-sm"
              :ui="{ base: 'px-0 py-0' }"
              @update:model-value="emitUpdate"
            />
            <span class="text-xs text-info font-semibold">{{ cadenceUnit }}</span>
          </div>
        </div>

        <!-- Col 4: Duration -->
        <div class="text-right pt-0.5">
          <div v-if="!hasNestedSteps && isDistanceStep" class="flex items-center justify-end gap-1">
            <UInput
              v-model.number="localDistance"
              :aria-label="`${localName || t('steps_name_placeholder')}: ${t('modal_distance')} (m)`"
              type="number"
              min="1"
              size="xs"
              variant="none"
              class="w-14 p-0 text-right text-muted font-semibold text-2xs"
              :ui="{ base: 'px-0 py-0' }"
              @update:model-value="emitUpdate"
            />
            <span class="text-2xs text-muted font-medium">m</span>
          </div>
          <div v-if="!hasNestedSteps" class="flex items-center justify-end gap-1">
            <UInput
              v-model.number="localDurationMin"
              :aria-label="`${localName || t('steps_name_placeholder')}: ${t('detail_duration_minutes')}`"
              type="number"
              size="xs"
              variant="none"
              placeholder="--"
              class="w-14 p-0 text-right text-muted font-semibold text-2xs"
              :ui="{ base: 'px-0 py-0' }"
              @update:model-value="emitUpdate"
            />
            <span class="text-2xs text-muted font-medium">min</span>
          </div>
        </div>

        <!-- Col 5: Intensity (Ramp Support) -->
        <div class="text-right pt-0.5">
          <div v-if="!hasNestedSteps" class="flex items-center justify-end gap-1">
            <div class="flex flex-col items-end">
              <div class="flex items-center gap-1">
                <UInput
                  v-model.number="localIntensityStart"
                  :aria-label="`${localName || t('steps_name_placeholder')}: ${localIsRamp ? $t({ key: 'intensity_start', ns: 'a11y' }) : t('detail_intensity')} (${intensityUnit})`"
                  type="number"
                  size="xs"
                  variant="none"
                  class="w-14 p-0 text-right font-semibold text-sm"
                  :ui="{ base: 'px-0 py-0' }"
                  @update:model-value="handleIntensityStartChange"
                />
                <template v-if="localIsRamp">
                  <span class="text-2xs text-muted font-semibold">-</span>
                  <UInput
                    v-model.number="localIntensityEnd"
                    :aria-label="`${localName || t('steps_name_placeholder')}: ${$t({ key: 'intensity_end', ns: 'a11y' })} (${intensityUnit})`"
                    type="number"
                    size="xs"
                    variant="none"
                    class="w-14 p-0 text-right font-semibold text-sm"
                    :ui="{ base: 'px-0 py-0' }"
                    @update:model-value="emitUpdate"
                  />
                </template>
                <span class="text-xs text-muted font-medium">{{ intensityUnit }}</span>
              </div>
              <UButton
                v-if="localType !== 'Rest'"
                variant="ghost"
                size="xs"
                class="p-0 h-auto"
                :color="localIsRamp ? 'primary' : 'neutral'"
                @click="
                  () => {
                    void toggleRamp()
                  }
                "
              >
                {{ localIsRamp ? t('steps_ramp_on') : t('steps_set_ramp') }}
              </UButton>
            </div>
          </div>
        </div>

        <!-- Col 6: Metric Value (Watts/BPM/Pace) -->
        <div class="text-right pt-0.5">
          <div v-if="!hasNestedSteps" class="text-sm font-semibold text-primary tabular-nums">
            {{ formattedValue }}<span class="text-2xs ml-0.5 text-muted">{{ valueUnit }}</span>
          </div>
        </div>

        <!-- Col 7: Actions -->
        <div
          class="flex items-center justify-end opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity pt-0.5"
        >
          <UDropdownMenu
            :items="[
              [
                {
                  label: t('steps_menu_add_after'),
                  icon: 'i-ph-plus-bold',
                  onSelect: () => $emit('add-after')
                },
                {
                  label: t('steps_menu_add_nested'),
                  icon: 'i-ph-caret-double-right-bold',
                  onSelect: () => $emit('add-nested')
                },
                {
                  label: t('steps_menu_remove'),
                  icon: 'i-ph-trash-bold',
                  color: 'error' as const,
                  onSelect: () => $emit('remove')
                }
              ]
            ]"
          >
            <UButton
              :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
              color="neutral"
              variant="ghost"
              size="xs"
              icon="i-ph-dots-three-bold"
            />
          </UDropdownMenu>
        </div>
      </div>

      <!-- Mobile Layout (simplified) -->
      <div class="flex flex-col gap-2 sm:hidden px-1">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0 flex-1">
            <div class="cursor-grab active:cursor-grabbing text-dimmed drag-handle">
              <UIcon name="i-ph-dots-six-bold" class="w-4 h-4" />
            </div>
            <div
              class="w-2.5 h-2.5 rounded-full flex-shrink-0"
              :style="{ backgroundColor: stepColor }"
            />
            <UInput
              v-model="localName"
              :aria-label="t('steps_name_placeholder')"
              :placeholder="t('steps_name_placeholder')"
              size="sm"
              variant="none"
              class="p-0 font-semibold flex-1 hover:bg-elevated rounded px-1 transition-colors"
              :ui="{ base: 'px-0 py-0' }"
              @update:model-value="emitUpdate"
            />
          </div>
          <div class="flex items-center gap-2">
            <UiReorderButtons
              :index="index"
              :length="count"
              :label="localName || t('steps_name_placeholder')"
              @move="$emit('move', $event)"
            />
            <UInput
              v-if="!hasNestedSteps && isDistanceStep"
              v-model.number="localDistance"
              :aria-label="`${localName || t('steps_name_placeholder')}: ${t('modal_distance')} (m)`"
              type="number"
              min="1"
              size="xs"
              variant="none"
              class="w-14 p-0 text-right font-semibold"
              :ui="{ base: 'px-0 py-0' }"
              @update:model-value="emitUpdate"
            />
            <span v-if="!hasNestedSteps && isDistanceStep" class="text-2xs text-muted font-semibold"
              >m</span
            >
            <UInput
              v-if="!hasNestedSteps"
              v-model.number="localDurationMin"
              :aria-label="`${localName || t('steps_name_placeholder')}: ${t('detail_duration_minutes')}`"
              type="number"
              size="xs"
              variant="none"
              class="w-14 p-0 text-right font-semibold"
              :ui="{ base: 'px-0 py-0' }"
              @update:model-value="emitUpdate"
            />
            <span v-if="!hasNestedSteps" class="text-2xs text-muted font-semibold">min</span>
            <UButton
              :aria-label="$t({ key: 'a11y_delete', ns: 'common' })"
              color="neutral"
              variant="ghost"
              size="xs"
              icon="i-ph-trash-bold"
              @click="
                () => {
                  void $emit('remove')
                }
              "
            />
          </div>
        </div>
        <div v-if="!hasNestedSteps" class="flex items-center gap-4 pl-4.5">
          <USelect
            v-model="localType"
            :aria-label="`${localName || t('steps_name_placeholder')}: ${$t({ key: 'step_type', ns: 'a11y' })}`"
            :items="typeOptions"
            size="xs"
            class="w-24"
            @update:model-value="emitUpdate"
          />
          <div class="flex flex-col items-center gap-0.5">
            <div class="flex items-center gap-1">
              <UInput
                v-model.number="localIntensityStart"
                :aria-label="`${localName || t('steps_name_placeholder')}: ${localIsRamp ? $t({ key: 'intensity_start', ns: 'a11y' }) : t('detail_intensity')} (${intensityUnit})`"
                type="number"
                size="xs"
                class="w-12 text-center font-semibold"
                @update:model-value="handleIntensityStartChange"
              />
              <template v-if="localIsRamp">
                <span class="text-2xs text-muted">-</span>
                <UInput
                  v-model.number="localIntensityEnd"
                  :aria-label="`${localName || t('steps_name_placeholder')}: ${$t({ key: 'intensity_end', ns: 'a11y' })} (${intensityUnit})`"
                  type="number"
                  size="xs"
                  class="w-12 text-center font-semibold"
                  @update:model-value="emitUpdate"
                />
              </template>
              <span class="text-2xs text-muted font-semibold">{{ intensityUnitShort }}</span>
            </div>
            <UButton
              v-if="localType !== 'Rest'"
              variant="ghost"
              size="xs"
              class="p-0 h-auto"
              :color="localIsRamp ? 'primary' : 'neutral'"
              @click="
                () => {
                  void toggleRamp()
                }
              "
            >
              {{ localIsRamp ? t('steps_ramp') : t('steps_add_ramp') }}
            </UButton>
          </div>
          <div class="flex items-center gap-1">
            <UInput
              v-model.number="localCadence"
              :aria-label="`${localName || t('steps_name_placeholder')}: ${$t({ key: 'detail_cadence', ns: 'workout' })}`"
              type="number"
              size="xs"
              class="w-16 text-center font-semibold text-info"
              @update:model-value="emitUpdate"
            />
            <span class="text-xs text-info font-semibold">{{ cadenceUnit }}</span>
          </div>
        </div>
        <!-- For repeats on mobile, just show the type/reps if it has children -->
        <div v-else class="flex items-center gap-4 pl-4.5">
          <USelect
            v-model="localType"
            :aria-label="`${localName || t('steps_name_placeholder')}: ${$t({ key: 'step_type', ns: 'a11y' })}`"
            :items="typeOptions"
            size="xs"
            class="w-24"
            @update:model-value="emitUpdate"
          />
          <div class="flex items-center gap-1">
            <span class="text-xs text-muted font-medium">x</span>
            <UInput
              v-model.number="localReps"
              :aria-label="`${localName || t('steps_name_placeholder')}: ${t('strength_col_reps')}`"
              type="number"
              size="xs"
              variant="none"
              class="w-10 p-0 font-semibold text-primary text-2xs"
              :ui="{ base: 'px-0 py-0' }"
              @update:model-value="emitUpdate"
            />
          </div>
        </div>
      </div>
    </div>

    <!-- Nested Steps -->
    <div v-if="hasNestedSteps" class="ml-2 border-l border-primary/25 pl-2 mt-1 space-y-1">
      <draggable
        :model-value="step.steps"
        item-key="uid"
        handle=".drag-handle"
        ghost-class="opacity-50"
        data-reorder-list
        @update:model-value="updateStepsOrder"
        @change="$emit('update:duration')"
      >
        <template #item="{ element: child, index: cIdx }">
          <WorkoutStepRow
            :step="child"
            :index="cIdx"
            :count="step.steps.length"
            :depth="depth + 1"
            :metric="metric"
            :workout-type="workoutType"
            :user-ftp="userFtp"
            :sport-settings="sportSettings"
            @remove="removeNested(cIdx)"
            @update:duration="$emit('update:duration')"
            @update:power="$emit('update:power')"
            @add-nested="addNestedToChild(child)"
            @add-after="addStepAfterNested(cIdx)"
            @update:step="updateChildStep(cIdx, $event)"
            @move="moveNested(cIdx, $event)"
          />
        </template>
      </draggable>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { chartColors } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'
  import { isRunningCadenceFamily, resolveCadenceUnit, toCanonicalCadence } from '#shared/cadence'

  import { prescribedStepLength } from '#shared/planned-step-distance'
  import { plannedStepReps } from '#shared/planned-step-traversal'

  import draggable from 'vuedraggable'
  import UiReorderButtons from '~/components/ui/ReorderButtons.vue'
  import { moveItem } from '~/utils/reorder'
  import { safeRandomUUID } from '~/utils/uuid'
  import {
    getStepMetric,
    getTargetForMetric,
    getUnconvertibleUnit
  } from '~/utils/step-target-units'
  import { stepPaceTime, stepPaceUnit } from '~/utils/step-pace'
  import { createDraftStep, nestDraftStep, toDurationMin } from '~/utils/workout-step-draft'
  import { ZONE_COLORS } from '~/utils/zone-colors'

  const { t } = useTranslate('planned-workout')
  const { units: distanceUnits } = useDistanceUnits()

  const props = defineProps<{
    step: any
    index: number
    count: number
    depth: number
    metric: 'power' | 'hr' | 'pace'
    workoutType?: string | null
    userFtp?: number
    sportSettings?: any
  }>()

  const emit = defineEmits([
    'remove',
    'update:duration',
    'update:power',
    'add-nested',
    'add-after',
    'update:step',
    'move'
  ])

  const typeOptions = computed(() =>
    [
      ['Warmup', 'steps_type_warmup'],
      ['Active', 'steps_type_active'],
      ['Rest', 'steps_type_rest'],
      ['Cooldown', 'steps_type_cooldown']
    ].map(([value, key]) => ({ value: value!, label: t.value(key!) }))
  )

  // A step planned by distance need not have a time, which is not the same as taking none.
  const shownMinutes = (step: any): number | '' =>
    step._durationMin || (Number(step.distance) > 0 ? '' : 0)

  // Local state
  const localName = ref(props.step.name || '')
  const localType = ref(props.step.type || 'Active')
  const localDurationMin = ref(shownMinutes(props.step))
  const localDistance = ref(props.step.distance || 0)
  const localIntensityStart = ref(props.step._intensityStartPct || 0)
  const localIntensityEnd = ref(props.step._intensityEndPct || 0)
  const localIsRamp = ref(!!props.step._isRamp)
  // Some runs store the cadence of one leg, which is doubled to match the "spm" next to it.
  const shownCadence = (cadence: any) =>
    toCanonicalCadence(cadence, isRunningCadenceFamily(props.workoutType)) || null
  const localCadence = ref(shownCadence(props.step.cadence))
  // What the input last wrote: showing it converted would change the number while it is typed.
  let typedCadence: unknown
  const localReps = ref(plannedStepReps(props.step))

  // Watch for external changes
  watch(
    () => props.step,
    (newStep, oldStep) => {
      localName.value = newStep.name || ''
      localType.value = newStep.type || 'Active'
      localDurationMin.value = shownMinutes(newStep)
      // An emptied input stays empty until a number is typed.
      if (Number(localDistance.value) > 0 || newStep.uid !== oldStep?.uid) {
        localDistance.value = newStep.distance || 0
      }
      localIntensityStart.value = newStep._intensityStartPct || 0
      localIntensityEnd.value = newStep._intensityEndPct || 0
      localIsRamp.value = !!newStep._isRamp
      if (typedCadence === undefined || (newStep.cadence || null) !== typedCadence) {
        localCadence.value = shownCadence(newStep.cadence)
      }
      localReps.value = plannedStepReps(newStep)
    },
    { deep: true }
  )

  const hasNestedSteps = computed(
    () => Array.isArray(props.step.steps) && props.step.steps.length > 0
  )
  const isDistanceStep = computed(
    () => prescribedStepLength(props.step, props.workoutType).type === 'distance'
  )
  const indentStyle = computed(() => ({ paddingLeft: `${Math.min(props.depth, 5) * 12}px` }))

  // A step with only another kind of target keeps showing that one.
  const rowMetric = computed(() => getStepMetric(props.step, props.metric))

  const absoluteUnit = computed(() =>
    getUnconvertibleUnit(getTargetForMetric(props.step, rowMetric.value), rowMetric.value, props)
  )

  const intensityUnit = computed(() => {
    if (absoluteUnit.value) return absoluteUnit.value === 'w' ? 'W' : absoluteUnit.value
    if (rowMetric.value === 'power') return '%'
    if (rowMetric.value === 'hr') return '% LTHR'
    return `% ${t.value('steps_metric_upper_pace')}`
  })

  const intensityUnitShort = computed(() => (absoluteUnit.value ? intensityUnit.value : '%'))

  const cadenceUnit = computed(() => {
    if (props.workoutType) return resolveCadenceUnit(props.workoutType)
    return rowMetric.value === 'pace' ? 'spm' : 'rpm'
  })

  const paceContext = computed(() => ({
    workoutType: props.workoutType,
    distanceUnits: distanceUnits.value
  }))

  const valueUnit = computed(() => {
    if (rowMetric.value === 'power') return 'W'
    if (rowMetric.value === 'hr') return 'bpm'
    return stepPaceUnit(paceContext.value).label
  })

  const currentIntensity = computed(() => {
    return localIsRamp.value
      ? (localIntensityStart.value + localIntensityEnd.value) / 200
      : localIntensityStart.value / 100
  })

  const zoneName = computed(() => {
    if (absoluteUnit.value) return '-'
    const intensity = currentIntensity.value
    let zones = []
    let refValue = 0

    if (rowMetric.value === 'power') {
      zones = props.sportSettings?.powerZones || []
      refValue = props.sportSettings?.ftp || props.userFtp || 0
    } else if (rowMetric.value === 'hr') {
      zones = props.sportSettings?.hrZones || []
      refValue = props.sportSettings?.lthr || 0
    } else {
      zones = props.sportSettings?.paceZones || []
      refValue = props.sportSettings?.thresholdPace || 0
    }

    if (zones.length > 0 && refValue > 0) {
      const absValue = intensity * refValue
      const idx = zones.findIndex((z: any) => absValue <= Number(z.max))
      return idx !== -1 ? `Z${idx + 1}` : 'Z?'
    }

    // Fallback
    if (intensity <= 0.55) return 'Z1'
    else if (intensity <= 0.75) return 'Z2'
    else if (intensity <= 0.9) return 'Z3'
    else if (intensity <= 1.05) return 'Z4'
    else if (intensity <= 1.2) return 'Z5'
    return 'Z6'
  })

  const stepColor = computed(() => {
    if (hasNestedSteps.value) return 'transparent'
    if (absoluteUnit.value) return chartColors.gray
    const intensity = currentIntensity.value
    let colorIdx = 0
    if (intensity <= 0.55) colorIdx = 0
    else if (intensity <= 0.75) colorIdx = 1
    else if (intensity <= 0.9) colorIdx = 2
    else if (intensity <= 1.05) colorIdx = 3
    else if (intensity <= 1.2) colorIdx = 4
    else colorIdx = 5

    return ZONE_COLORS[colorIdx] || chartColors.gray
  })

  const formattedValue = computed(() => {
    const intensity = currentIntensity.value
    let refValue = 0
    if (rowMetric.value === 'power') refValue = props.sportSettings?.ftp || props.userFtp || 0
    else if (rowMetric.value === 'hr') refValue = props.sportSettings?.lthr || 0
    else refValue = props.sportSettings?.thresholdPace || 0

    if (!refValue) return '-'

    if (rowMetric.value === 'pace') {
      return stepPaceTime(intensity * refValue, paceContext.value) ?? '-'
    }

    return Math.round(intensity * refValue)
  })

  function handleIntensityStartChange() {
    if (!localIsRamp.value) {
      localIntensityEnd.value = localIntensityStart.value
    }
    emitUpdate()
  }

  type StepTimes = { durationSeconds?: number; duration?: number }
  /** The distance typed last with the times it got, and the length before the typing. */
  let typedDistance: {
    distance: number
    times: StepTimes
    from: { distance: number; times: StepTimes }
  } | null = null

  function emitUpdate() {
    const updatedStep = { ...props.step }
    updatedStep.name = localName.value
    updatedStep.type = localType.value
    updatedStep.reps = localReps.value
    // Imported steps count repeats under other names, which would come back once `reps` is cleared.
    delete updatedStep.repeat
    delete updatedStep.intervals
    if (localCadence.value !== shownCadence(props.step.cadence)) {
      updatedStep.cadence = localCadence.value
      typedCadence = localCadence.value || null
    }
    // The input holds rounded minutes, so only a changed value may overwrite the seconds.
    if (localDurationMin.value !== shownMinutes(props.step)) {
      updatedStep.durationSeconds = Math.round(Number(localDurationMin.value) * 60)
      updatedStep.duration = updatedStep.durationSeconds
      // A typed time replaces the distance, which would otherwise still set the length.
      // An emptied input is no time yet, and the step would be left without any length.
      if (updatedStep.durationSeconds > 0) {
        delete updatedStep.distance
        if (updatedStep._base) updatedStep._base = { ...updatedStep._base, distance: undefined }
      }
    }

    const distance = Number(localDistance.value)
    const oldDistance = Number(props.step.distance) || 0
    if (isDistanceStep.value && distance > 0 && distance !== oldDistance) {
      updatedStep.distance = distance
      updatedStep.prescribedBy = 'distance'
      // The time of the step is an estimate, which stays at the same speed. Every key press comes
      // here, so it is counted from where the typing began: "3000" passes through 3 and 30, and
      // their rounded times would add up to a wrong one.
      const stepTimes = {
        durationSeconds: props.step.durationSeconds,
        duration: props.step.duration
      }
      const isStillTyping =
        typedDistance?.distance === oldDistance &&
        typedDistance.times.durationSeconds === stepTimes.durationSeconds &&
        typedDistance.times.duration === stepTimes.duration
      const from = isStillTyping ? typedDistance!.from : { distance: oldDistance, times: stepTimes }
      const times = { ...stepTimes }
      for (const field of ['durationSeconds', 'duration'] as const) {
        const seconds = from.times[field]
        if (!seconds || !from.distance) continue
        times[field] = Math.max(1, Math.round((seconds * distance) / from.distance))
        updatedStep[field] = times[field]
      }
      typedDistance = { distance, times, from }
      localDurationMin.value = toDurationMin(
        updatedStep.durationSeconds || updatedStep.duration || 0
      )
    }

    // Internal state for editor
    updatedStep._durationMin = localDurationMin.value || 0
    updatedStep._intensityStartPct = localIntensityStart.value
    updatedStep._intensityEndPct = localIntensityEnd.value
    updatedStep._isRamp = localIsRamp.value

    const intensityChanged =
      localIntensityStart.value !== (props.step._intensityStartPct || 0) ||
      localIntensityEnd.value !== (props.step._intensityEndPct || 0) ||
      localIsRamp.value !== !!props.step._isRamp
    if (intensityChanged) applyIntensity(updatedStep)

    emit('update:step', updatedStep)
    emit('update:duration')
  }

  function applyIntensity(updatedStep: any) {
    const unit = absoluteUnit.value
    // Without a threshold the inputs hold the absolute target itself.
    const scale = unit ? 1 : 100
    const target: any = {}
    if (localIsRamp.value || localIntensityStart.value !== localIntensityEnd.value) {
      target.range = {
        start: localIntensityStart.value / scale,
        end: localIntensityEnd.value / scale
      }
      target.ramp = localIsRamp.value
    } else {
      target.value = localIntensityStart.value / scale
    }

    // Update the correct metric object and CLEAR others to prevent backend confusion
    if (rowMetric.value === 'power') {
      updatedStep.power = { ...target, units: unit || '%' }
      updatedStep.primaryTarget = 'power'
    } else if (rowMetric.value === 'hr') {
      updatedStep.heartRate = { ...target, units: unit || 'LTHR' }
      updatedStep.primaryTarget = 'heartRate'
    } else {
      const threshold = Number(props.sportSettings?.thresholdPace || 0)
      if (unit) {
        updatedStep.pace = { ...target, units: unit }
      } else if (threshold <= 0) {
        updatedStep.pace = { metric: 'pace', kind: 'freeform', unresolved: true }
      } else if (target.range) {
        updatedStep.pace = {
          metric: 'pace',
          kind: 'relative',
          relativeToThreshold: { min: target.range.start, max: target.range.end },
          rangeMps: { min: target.range.start * threshold, max: target.range.end * threshold },
          range: { start: target.range.start * threshold, end: target.range.end * threshold },
          units: 'm/s',
          ramp: target.ramp === true
        }
      } else {
        const value = Number(target.value || 0) * threshold
        updatedStep.pace = {
          metric: 'pace',
          kind: 'relative',
          relativeToThreshold: { min: Number(target.value || 0), max: Number(target.value || 0) },
          rangeMps: { min: value, max: value },
          range: { start: value, end: value },
          units: 'm/s'
        }
      }
      updatedStep.primaryTarget = 'pace'
    }
  }

  function toggleRamp() {
    localIsRamp.value = !localIsRamp.value
    if (!localIsRamp.value) {
      localIntensityEnd.value = localIntensityStart.value
    }
    emitUpdate()
  }

  function updateStepsOrder(newSteps: any[]) {
    const updatedStep = { ...props.step }
    updatedStep.steps = newSteps
    emit('update:step', updatedStep)
  }

  function moveNested(from: number, to: number) {
    updateStepsOrder(moveItem(props.step.steps, from, to))
    emit('update:duration')
  }

  function updateChildStep(idx: number, child: any) {
    if (props.step.steps) {
      const updatedStep = { ...props.step }
      updatedStep.steps = [...props.step.steps]
      updatedStep.steps[idx] = child
      emit('update:step', updatedStep)
      emit('update:duration')
    }
  }

  function removeNested(idx: number) {
    const updatedStep = { ...props.step }
    updatedStep.steps = [...props.step.steps]
    updatedStep.steps.splice(idx, 1)
    // Without steps the set has nothing to do, and would be saved as a step with no length.
    if (!updatedStep.steps.length) return emit('remove')
    emit('update:step', updatedStep)
    emit('update:duration')
  }

  function createStep(name: string, durationSeconds: number, share: number) {
    return createDraftStep({
      uid: safeRandomUUID(),
      name,
      metric: props.metric,
      durationSeconds,
      share,
      thresholdPace: props.sportSettings?.thresholdPace
    })
  }

  function addNestedToChild(child: any) {
    const idx = props.step.steps.findIndex((s: any) => s.uid === child.uid)
    if (idx === -1) return
    updateChildStep(
      idx,
      nestDraftStep(child, createStep(t.value('steps_default_interval'), 60, 1), safeRandomUUID())
    )
  }

  function addStepAfterNested(idx: number) {
    const updatedStep = { ...props.step }
    updatedStep.steps = [...props.step.steps]
    updatedStep.steps.splice(idx + 1, 0, createStep(t.value('steps_default_new'), 300, 0.7))
    emit('update:step', updatedStep)
    emit('update:duration')
  }
</script>
