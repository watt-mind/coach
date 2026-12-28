<template>
  <div class="workout-chart-container">
    <div
      v-if="normalizedSteps.length === 0 && activeStepsTab !== 'edit'"
      class="rounded-xl border border-default bg-muted p-5"
    >
      <div class="text-sm font-semibold text-highlighted">{{ t('chart_no_steps_title') }}</div>
      <p class="mt-2 text-sm text-muted">
        {{ structureDescription || t('chart_no_steps_desc') }}
      </p>
    </div>

    <div v-else class="space-y-4">
      <div v-if="mainSet">
        <h2 class="text-2xl font-semibold tabular-nums text-highlighted">{{ mainSet.work }}</h2>
        <p v-if="mainSet.rest" class="text-base tabular-nums text-muted">{{ mainSet.rest }}</p>
      </div>

      <!-- Legend -->
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <span class="text-muted">{{
          t('chart_planned_intensity', {
            unit:
              chartPreference === 'hr'
                ? 'LTHR'
                : chartPreference === 'pace'
                  ? t('chart_pace')
                  : 'FTP'
          })
        }}</span>
        <div v-if="cadencePath" class="flex items-center gap-1.5">
          <div class="h-0.5 w-3 bg-data-blue" />
          <span class="text-muted">{{ t('detail_cadence') }}</span>
        </div>
      </div>

      <!-- Chart -->
      <div class="relative">
        <!-- Y-axis labels -->
        <div class="flex">
          <div
            class="flex flex-col justify-between text-xs text-muted w-8 sm:w-12 pr-1 sm:pr-2 text-right h-[140px] sm:h-[200px]"
          >
            <span v-for="label in yAxisLabels" :key="label"
              >{{ label }}{{ isAbsoluteScale ? '' : '%' }}</span
            >
          </div>

          <!-- Chart area -->
          <div class="flex-1 relative min-w-0 h-[140px] sm:h-[200px]">
            <!-- Grid lines -->
            <div class="absolute inset-0 flex flex-col justify-between">
              <div v-for="label in yAxisLabels" :key="label" class="border-t border-default" />
            </div>

            <!-- Power bars -->
            <div
              class="absolute inset-0 flex items-end gap-0.5"
              @mousemove="handleGlobalMouseMove"
              @mouseup="handleGlobalMouseUp"
              @mouseleave="handleGlobalMouseUp"
            >
              <div
                v-for="(step, index) in normalizedSteps"
                :key="index"
                :style="getStepContainerStyle(step)"
                class="relative flex items-end h-full group/bar"
                :class="[
                  selectedStepUid === step.uid ? 'z-20' : 'z-0',
                  { 'opacity-40': selectedStepUid && selectedStepUid !== step.uid }
                ]"
                @mousedown="handleBarMouseDown($event, step)"
              >
                <UTooltip :content="{ side: 'top' }" class="w-full h-full flex items-end">
                  <template #text>
                    <div class="font-semibold">{{ getStepName(step) }}</div>
                    <div class="text-2xs opacity-80 mt-1">
                      {{ formatStepDuration(step) }} @
                      <span>{{ formatPowerTarget(step) }}</span>
                    </div>
                    <div v-if="hasRefValue" class="text-2xs opacity-80">
                      <span>{{ getAvgLabel(step) }}</span>
                    </div>
                  </template>

                  <!-- Wrapper to force stacking context -->
                  <div
                    class="relative w-full h-full flex items-end cursor-pointer"
                    :class="[
                      {
                        'ring-2 ring-primary ring-inset rounded-sm ': selectedStepUid === step.uid
                      }
                    ]"
                  >
                    <!-- Range Shade -->
                    <div
                      v-if="getStepRange(step)"
                      :style="getStepRangeShadeStyle(step)"
                      class="absolute left-0 w-full pointer-events-none border-y border-current/40"
                    />
                    <!-- Bar -->
                    <div
                      :style="getStepBarStyle(step)"
                      class="w-full transition-all group-hover/bar:opacity-80"
                    />

                    <!-- Drag Handle (Top Edge) -->
                    <div
                      v-if="canDrag(step)"
                      class="absolute left-0 w-full h-4 -translate-y-1/2 cursor-ns-resize z-30 flex items-center justify-center group/handle"
                      :style="{ bottom: getHandleBottom(step) }"
                      @mousedown.stop="handleHandleMouseDown($event, step)"
                    >
                      <div
                        class="w-4 h-1 bg-white/40 rounded-full opacity-0 group-hover/handle:opacity-100 transition-opacity"
                      />
                    </div>
                  </div>
                </UTooltip>
              </div>
            </div>

            <!-- Cadence Line Overlay -->
            <svg
              v-if="cadencePath"
              class="pointer-events-none absolute inset-0 z-10 size-full"
              preserveAspectRatio="none"
              viewBox="0 0 1000 100"
            >
              <path
                :d="cadencePath"
                fill="none"
                stroke="var(--color-data-blue)"
                stroke-width="2"
                vector-effect="non-scaling-stroke"
              />
            </svg>
          </div>
          <!-- Cadence Y-axis labels -->
          <div
            v-if="cadencePath"
            class="flex flex-col justify-between text-xs text-muted w-8 sm:w-12 pl-1 sm:pl-2 text-left h-[140px] sm:h-[200px]"
          >
            <span v-for="label in cadenceAxisLabels" :key="label">{{ label }}</span>
          </div>
        </div>

        <!-- X-axis (time) -->
        <div class="ml-8 mt-2 flex sm:ml-12" :class="{ 'mr-8 sm:mr-12': cadencePath }">
          <div class="flex flex-1 justify-between whitespace-nowrap text-xs text-muted">
            <span>0:00</span>
            <span class="max-sm:hidden">{{ formatDuration(totalDuration / 4) }}</span>
            <span>{{ formatDuration(totalDuration / 2) }}</span>
            <span class="max-sm:hidden">{{ formatDuration((totalDuration * 3) / 4) }}</span>
            <span>{{ formatDuration(totalDuration) }}</span>
          </div>
        </div>
      </div>

      <!-- Step breakdown -->
      <div class="space-y-2">
        <h3 class="border-b border-default pb-2 mb-4 text-sm font-semibold text-highlighted">
          {{ t('chart_steps_title') }}
        </h3>

        <div v-if="activeStepsTab === 'view'" class="space-y-1">
          <div
            class="hidden sm:grid items-center gap-4 px-2 text-xs font-medium text-muted"
            :class="stepRowColumns"
          >
            <div />
            <div>{{ t('chart_col_step') }}</div>
            <div class="text-right">{{ t('chart_col_duration') }}</div>
            <div class="text-center">{{ t('chart_col_zone') }}</div>
            <div class="text-center">{{ hasCadence ? t('chart_col_cadence') : '' }}</div>
            <div class="text-right">{{ t('chart_col_target') }}</div>
            <div v-if="hasRefValue" class="text-right">{{ t('chart_avg') }}</div>
          </div>
          <div
            v-for="(step, index) in normalizedSteps"
            :key="index"
            class="rounded hover:bg-muted transition-colors p-2"
          >
            <!-- Mobile View -->
            <div class="flex flex-col gap-1.5 sm:hidden">
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2 min-w-0">
                  <div
                    class="w-3 h-3 rounded-full flex-shrink-0"
                    :style="{ backgroundColor: getStepColor(step) }"
                  />
                  <span class="text-sm font-medium truncate" :style="getStepIndentStyle(step)">{{
                    getStepName(step)
                  }}</span>
                </div>
                <div class="text-xs tabular-nums text-muted flex-shrink-0">
                  {{ formatStepDuration(step) }}
                </div>
              </div>

              <div class="flex flex-wrap items-center justify-between text-xs pl-5">
                <div class="text-muted">{{ getStepTypeLabel(step) }}</div>

                <div class="flex items-center text-right">
                  <!-- Zone -->
                  <div class="w-8 text-center font-semibold text-default flex-shrink-0">
                    {{ getStepZone(step)?.name || '-' }}
                  </div>

                  <!-- Cadence -->
                  <div class="w-16 flex-shrink-0">
                    <span
                      class="text-info"
                      :class="{
                        'text-default': getStepCadenceMeta(step).inferred
                      }"
                    >
                      <template v-if="!getStepCadenceMeta(step).inferred">{{
                        formatStepCadence(step)
                      }}</template>
                    </span>
                  </div>

                  <!-- Avg Watts -->
                  <div v-if="hasRefValue" class="w-14 whitespace-nowrap text-muted flex-shrink-0">
                    {{ getAvgLabel(step) }}
                  </div>

                  <!-- Power % -->
                  <div class="w-18 font-semibold flex-shrink-0">
                    <span>{{ formatPowerTarget(step) }}</span>
                  </div>
                </div>
              </div>
            </div>

            <!-- Desktop View -->
            <div class="hidden sm:grid items-center gap-4" :class="stepRowColumns">
              <div
                class="w-3 h-3 rounded-full flex-shrink-0 mt-1"
                :style="{ backgroundColor: getStepColor(step) }"
              />
              <div class="min-w-0" :style="getStepIndentStyle(step)">
                <div class="text-sm font-medium truncate">{{ getStepName(step) }}</div>
                <div v-if="getStepTypeLabel(step)" class="text-xs text-muted">
                  {{ getStepTypeLabel(step) }}
                </div>
              </div>
              <div class="text-right text-sm tabular-nums whitespace-nowrap">
                {{ formatStepDuration(step) }}
              </div>
              <div class="text-center text-sm font-semibold text-muted">
                {{ getStepZone(step)?.name || '-' }}
              </div>
              <div
                class="text-sm text-info font-semibold text-center whitespace-nowrap"
                :class="{
                  'text-default': getStepCadenceMeta(step).inferred
                }"
              >
                <span v-if="!getStepCadenceMeta(step).inferred">{{ formatStepCadence(step) }}</span>
              </div>
              <div class="text-right text-sm font-semibold tabular-nums whitespace-nowrap">
                {{ formatPowerTarget(step) }}
              </div>

              <!-- Average Value -->
              <div
                v-if="hasRefValue"
                class="text-right text-sm tabular-nums text-muted whitespace-nowrap"
              >
                {{ getAvgLabel(step) }}
              </div>
            </div>
          </div>
        </div>

        <!-- Editor Tab -->
        <div v-else-if="activeStepsTab === 'edit'">
          <WorkoutStepsEditor
            :steps="previewSteps || getStructuredWorkoutPayload(workout)?.steps || []"
            :user-ftp="sportUserFtp"
            :sport-settings="effectiveSportSettings"
            :preference="chartPreference"
            :workout-type="workout?.type"
            :is-import="isIntervalsImport(getStructuredWorkoutPayload(workout))"
            :saving="saving"
            @update:steps="handleStepsUpdate"
            @save="$emit('save', $event)"
            @cancel="activeStepsTab = 'view'"
          />
        </div>
      </div>

      <!-- Zone Distribution -->
      <div v-if="usedZones.length" class="pt-4 border-t border-default">
        <h4 class="text-sm font-semibold text-highlighted mb-3">{{ t('chart_time_in_zone') }}</h4>

        <!-- Stacked Horizontal Bar -->
        <div class="h-6 w-full rounded-md overflow-hidden flex relative bg-elevated mb-3">
          <UTooltip
            v-for="(zone, index) in zoneDistribution"
            :key="index"
            :text="getZoneSegmentTooltip(zone)"
            :content="{ side: 'top' }"
            class="h-full relative group transition-all hover:opacity-90"
            :style="{
              width: `${(zone.duration / totalDuration) * 100}%`,
              backgroundColor: zone.color
            }"
          >
            <div class="w-full h-full" />
          </UTooltip>
        </div>

        <!-- Legend -->
        <div class="flex flex-wrap gap-x-6 gap-y-1 text-sm tabular-nums">
          <div v-for="zone in usedZones" :key="zone.name" class="flex items-center gap-1.5">
            <div class="size-2 shrink-0 rounded-full" :style="{ backgroundColor: zone.color }" />
            <span class="font-medium text-highlighted">{{ zone.name }}</span>
            <span class="text-muted"
              >{{ formatDuration(zone.duration) }} ·
              {{ Math.round((zone.duration / totalDuration) * 100) }}%</span
            >
          </div>
        </div>
      </div>

      <!-- Summary Stats -->
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-default">
        <div class="text-center">
          <div class="text-xs text-muted">
            {{ t(hasOpenSteps ? 'chart_timed_duration' : 'chart_total_time') }}
          </div>
          <div class="text-lg font-semibold">{{ formatDuration(totalDuration) }}</div>
        </div>
        <div v-if="!isAbsoluteScale" class="text-center">
          <div class="text-xs text-muted">{{ t('chart_avg_intensity') }}</div>
          <div class="text-lg font-semibold">{{ Math.round(avgPower * 100) }}%</div>
        </div>
        <div v-if="!isAbsoluteScale" class="text-center">
          <div class="text-xs text-muted">{{ t('chart_max_intensity') }}</div>
          <div class="text-lg font-semibold">{{ Math.round(maxPower * 100) }}%</div>
        </div>
        <div v-if="hasRefValue" class="text-center">
          <div class="text-xs text-muted">
            {{
              t(
                chartPreference === 'hr'
                  ? 'chart_avg_hr'
                  : chartPreference === 'pace'
                    ? 'chart_avg_pace'
                    : 'chart_avg_power'
              )
            }}
          </div>
          <div class="text-lg font-semibold">
            {{
              getAvgValue({
                power: { value: avgPower },
                heartRate: { value: avgPower },
                pace: { value: avgPower }
              })
            }}
            {{ chartPreference === 'pace' ? paceUnit : absUnit }}
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { expandWallRests } from '#shared/planned-wall-rests'
  import { readPlannedSteps } from '#shared/planned-step-reading'
  import {
    formatCadenceWithUnit,
    isRunningCadenceFamily,
    toCanonicalCadence
  } from '#shared/cadence'
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { useZoneLabel } from '~/composables/useZoneLabel'
  import { chartColors } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'
  import { findMainSet } from '~/utils/main-set'
  import { stepPaceTime, stepPaceUnit } from '~/utils/step-pace'
  import { isOpenStep } from '~/utils/open-step'
  import { formatCompactDuration } from '~/utils/duration'
  import { ZONE_COLORS } from '~/utils/zone-colors'
  import {
    getStructuredWorkoutPayload,
    chartUserFtp,
    resolveWorkoutChartSportSettings,
    getWorkoutChartPreference
  } from '~/utils/workoutChartContext'
  import {
    isZoneTarget,
    targetMidpoint,
    targetPeak,
    toThresholdShare,
    type TargetMetric
  } from '~/utils/workout-target-share'
  import { findZoneIndex, getStepZones } from '~/utils/step-zones'
  import { getStepRepeats } from '~/utils/workout-analytics'
  import { estimateDistanceStepSeconds, isIntervalsImport } from '#shared/planned-step-distance'
  import { ensureStepUids, moveTargetTop, targetTop } from '~/utils/workout-step-draft'
  import { stepTypeRepeatsName } from '~/utils/step-type-label'
  import WorkoutStepsEditor from './planned/WorkoutStepsEditor.vue'

  const { enumLabel } = useEnumLabel()
  const zoneLabel = useZoneLabel()

  const { t } = useTranslate('workout')
  const { units: distanceUnits } = useDistanceUnits()

  const props = defineProps<{
    workout: any // structuredWorkout JSON
    userFtp?: number
    sportSettings?: any
    allowEdit?: boolean
    saving?: boolean
    stepsTab?: 'view' | 'edit'
  }>()

  const emit = defineEmits(['update:steps', 'save', 'cancel', 'update:stepsTab'])

  const activeStepsTab = computed({
    get: () => props.stepsTab || 'view',
    set: (val) => emit('update:stepsTab', val)
  })

  const METRIC_OF_PREFERENCE: Record<string, TargetMetric> = {
    hr: 'heartRate',
    pace: 'pace',
    power: 'power'
  }

  // Visual Manipulation State
  const selectedStepUid = ref<string | null>(null)
  const isDragging = ref(false)
  const dragStartStep = ref<any>(null)
  const dragStartY = ref(0)
  const dragStartIntensity = ref(0)
  // From the share the chart draws to the unit the step is written in.
  const dragFactor = ref<number | null>(null)

  function getHandleBottom(step: any) {
    const target = getStepTarget(step)
    const val = target?.range ? target.range.end : target?.value || 0
    return `${Math.min((val / chartMaxPower.value) * 100, 100)}%`
  }

  function handleBarMouseDown(event: MouseEvent, step: any) {
    selectedStepUid.value = step.uid
  }

  /** A zone is a whole number, so there is nothing to drag. */
  function canDrag(step: any) {
    const target = getStepTarget(step)
    return !!props.allowEdit && !!target && !isZoneTarget(target)
  }

  function handleHandleMouseDown(event: MouseEvent, step: any) {
    if (!canDrag(step)) return

    // Auto-switch to edit mode if not already there
    if (activeStepsTab.value !== 'edit') {
      activeStepsTab.value = 'edit'
    }

    isDragging.value = true
    dragAxis.value = getAxis(true)
    dragFactor.value = null
    selectedStepUid.value = step.uid
    dragStartStep.value = step
    dragStartY.value = event.clientY

    const target = getStepTarget(step)
    dragStartIntensity.value = target?.range ? target.range.end : target?.value || 0

    // Prevent text selection while dragging
    event.preventDefault()
  }

  function handleGlobalMouseMove(event: MouseEvent) {
    if (!isDragging.value || !dragStartStep.value) return

    // Find the chart container to get relative mouse position
    const chartEl = (event.currentTarget as HTMLElement).closest('.relative.min-w-0')
    if (!chartEl) return

    const { height } = chartEl.getBoundingClientRect()

    const change = ((dragStartY.value - event.clientY) / height) * chartMaxPower.value
    const newIntensity = Math.max(0.1, dragStartIntensity.value + change)

    // We must update the actual source steps in the workoutData payload
    // Ensure we are working on the current session steps
    let sourceSteps = previewSteps.value
    if (!sourceSteps) {
      sourceSteps = JSON.parse(
        JSON.stringify(getStructuredWorkoutPayload(props.workout)?.steps || [])
      )
    }

    const wasUpdated = updateIntensityRecursively(
      sourceSteps!,
      dragStartStep.value.uid,
      newIntensity
    )

    if (wasUpdated) {
      // Trigger reactivity and live preview
      previewSteps.value = [...sourceSteps!]
    }
  }

  function handleGlobalMouseUp() {
    if (isDragging.value) {
      isDragging.value = false
      dragAxis.value = null
      dragStartStep.value = null
      if (previewSteps.value) {
        emit('update:steps', previewSteps.value)
      }
    }
  }

  function updateIntensityRecursively(steps: any[], uid: string, newValue: number) {
    let found = false
    for (const step of steps) {
      if (step.uid === uid) {
        const target = getStepTarget(step)

        if (target && typeof target === 'object') {
          const current = targetTop(target)
          dragFactor.value ??= dragStartIntensity.value ? current / dragStartIntensity.value : 1
          const factor = dragFactor.value || 1
          // Watts, bpm and percentages are whole numbers.
          moveTargetTop(target, factor > 10 ? Math.round(newValue * factor) : newValue * factor)
          found = true
        }
      }

      if (step.steps && Array.isArray(step.steps)) {
        if (updateIntensityRecursively(step.steps, uid, newValue)) {
          found = true
        }
      }
    }
    return found
  }

  /** The draft the chart and the editor share, from the first edit until editing ends. */
  const previewSteps = ref<any[] | null>(null)
  watch(activeStepsTab, (tab) => {
    if (tab !== 'edit') previewSteps.value = null
  })

  const workoutData = computed(() => {
    const base = getStructuredWorkoutPayload(props.workout)
    if (activeStepsTab.value === 'edit' && previewSteps.value) {
      return { ...base, steps: previewSteps.value }
    }
    return base
  })

  const structureDescription = computed(() => {
    const description = String(
      workoutData.value?.description || props.workout?.description || ''
    ).trim()
    return description || null
  })

  const sportUserFtp = computed(() => chartUserFtp(props.workout, props.userFtp))
  const effectiveSportSettings = computed(() =>
    resolveWorkoutChartSportSettings(props.workout, props.sportSettings)
  )
  const chartTargetRefs = computed(() => ({
    ftp: Number(effectiveSportSettings.value?.ftp || sportUserFtp.value || 0),
    lthr: Number(effectiveSportSettings.value?.lthr || 0),
    maxHr: Number(effectiveSportSettings.value?.maxHr || 0),
    thresholdPace: Number(effectiveSportSettings.value?.thresholdPace || 0)
  }))
  const normalizedSteps = computed(() => {
    ensureStepUids(workoutData.value?.steps)
    return flattenWorkoutSteps(
      readPlannedSteps(
        expandWallRests(workoutData.value?.steps, {
          thresholdPace: effectiveSportSettings.value?.thresholdPace
        }),
        { isImport: isIntervalsImport(getStructuredWorkoutPayload(props.workout)) }
      )
    )
  })

  const chartPreference = computed(() => {
    const steps = workoutData.value?.steps || []
    let hasHr = false
    let hasPower = false
    let hasPace = false

    const hasValue = (obj: any) => {
      if (!obj) return false
      if (typeof obj.value === 'number') return true
      if (obj.range && typeof obj.range.start === 'number' && typeof obj.range.end === 'number')
        return true
      return false
    }

    const visit = (nodes: any[]) => {
      nodes.forEach((s: any) => {
        if (hasValue(s.heartRate)) hasHr = true
        if (hasValue(s.power)) hasPower = true
        if (hasValue(s.pace)) hasPace = true
        if (s.steps) visit(s.steps)
      })
    }
    visit(steps)

    return getWorkoutChartPreference(props.workout, props.sportSettings, {
      hasHr,
      hasPower,
      hasPace
    })
  })

  function handleStepsUpdate(newSteps: any[]) {
    previewSteps.value = newSteps
    emit('update:steps', newSteps)
  }

  const totalDuration = computed(() => {
    return normalizedSteps.value.reduce(
      (acc: number, step: any) => acc + (step.durationSeconds || step.duration || 0),
      0
    )
  })

  const isOpen = (step: any) => isOpenStep(step, props.workout?.type)
  const hasOpenSteps = computed(() => normalizedSteps.value.some(isOpen))

  function formatStepDuration(step: any) {
    return isOpen(step)
      ? t.value('chart_step_open')
      : formatDuration(step.durationSeconds || step.duration || 0)
  }

  /** Distance between two lines of the axis: a round number, for shares and for watts or bpm. */
  function axisStep(max: number) {
    if (max <= 1.5) return 0.25
    if (max <= 3) return 0.5
    return Math.ceil(max / 50) * 10
  }

  const highestTarget = computed(() => {
    let max = 0
    normalizedSteps.value.forEach((step: any) => {
      const val = targetPeak(getStepTarget(step))
      if (val > max) max = val
    })
    return max
  })

  // Watts and bpm stay as they are when the athlete has no threshold to compare them with.
  const isAbsoluteScale = computed(() =>
    normalizedSteps.value.some((step: any) => getStepTarget(step)?.absolute)
  )

  function getAxis(isEditing: boolean) {
    const max = highestTarget.value
    const step = axisStep(max)
    let lines = Math.max(Math.ceil(max / step), isAbsoluteScale.value ? 1 : Math.ceil(1 / step))
    // Room to drag the hardest step upwards.
    if (isEditing && lines * step - max < step / 2) lines++
    return { step, lines }
  }

  // The scale stands still during a drag, or the bar would move away from the pointer.
  const dragAxis = ref<{ step: number; lines: number } | null>(null)
  const axis = computed(() => dragAxis.value ?? getAxis(activeStepsTab.value === 'edit'))
  const chartMaxPower = computed(() => axis.value.lines * axis.value.step)

  const yAxisLabels = computed(() => {
    const { step, lines } = axis.value
    return Array.from({ length: lines + 1 }, (_, i) =>
      Math.round((lines - i) * step * (isAbsoluteScale.value ? 1 : 100))
    )
  })

  const avgPower = computed(() => {
    if (!normalizedSteps.value.length || totalDuration.value === 0) return 0
    const totalWork = normalizedSteps.value.reduce((acc: number, step: any) => {
      const target = getStepTarget(step)
      const val = target?.range ? (target.range.start + target.range.end) / 2 : target?.value || 0
      const duration = step.durationSeconds || step.duration || 0
      return acc + val * duration
    }, 0)
    return totalWork / totalDuration.value
  })

  const maxPower = computed(() => {
    if (!normalizedSteps.value.length) return 0
    return normalizedSteps.value.reduce(
      (acc: number, step: any) => Math.max(acc, targetPeak(getStepTarget(step))),
      0
    )
  })

  const cadenceAxisLabels = computed(() => {
    return [120, 96, 72, 48, 24, 0]
  })

  /** Drawn only from cadence the workout asks for; a guess would read as an instruction. */
  const cadencePath = computed(() => {
    let path = ''
    let currentTime = 0
    let connected = false
    for (const step of normalizedSteps.value) {
      const seconds = Number(step.durationSeconds || step.duration || 0)
      if (seconds <= 0) continue
      const cadence = getStepCadenceMeta(step)
      const startX = (currentTime / totalDuration.value) * 1000
      const endX = ((currentTime + seconds) / totalDuration.value) * 1000
      const y = 100 - (Math.max(0, Math.min(cadence.value, 120)) / 120) * 100
      if (!cadence.inferred) path += `${connected ? 'L' : 'M'} ${startX} ${y} L ${endX} ${y} `
      connected = !cadence.inferred
      currentTime += seconds
    }
    return path
  })

  /** "4 × 8 min at 257 W": what the workout asks for, before any chart. */
  const mainSet = computed(() => {
    const seconds = (step: any) => Number(step.durationSeconds || step.duration || 0)
    const target = (step: any) => {
      const value = getAvgValue(step)
      if (value === '-') return getStepIntensity(step) > 0 ? formatPowerTarget(step) : null
      const unit = chartPreference.value === 'pace' ? paceUnit.value : absUnit.value
      return `${value} ${unit}`
    }
    const set = findMainSet<any>(normalizedSteps.value, (step) => ({
      seconds: seconds(step),
      intensity: getStepIntensity(step),
      // The same words for another metric are another target.
      target: `${getStepMetric(step)} ${target(step)}`
    }))
    if (!set || !seconds(set.work)) return null
    // "8 min" next to a wattage, where "8m" reads as a distance.
    const duration = (step: any) =>
      seconds(step) % 60 === 0 && seconds(step) < 3600
        ? `${seconds(step) / 60} min`
        : formatDuration(seconds(step))
    const workTarget = set.isSameWork && target(set.work)
    const restTarget = set.rest && target(set.rest)
    return {
      work: workTarget
        ? t.value('chart_main_set', {
            count: set.count,
            duration: duration(set.work),
            target: workTarget
          })
        : `${set.count} × ${duration(set.work)}`,
      rest:
        set.rest && restTarget
          ? t.value('chart_main_set_rest', { duration: duration(set.rest), target: restTarget })
          : null
    }
  })

  const usedZones = computed(() => zoneDistribution.value.filter((zone) => zone.duration > 0))

  const zoneDistribution = computed(() => {
    const distribution = getStepZones(
      chartPreference.value,
      effectiveSportSettings.value,
      sportUserFtp.value
    ).map((zone, index) => ({
      ...zone,
      longName: zoneLabel(zone.longName) || t.value('chart_zone_number', { number: index + 1 }),
      duration: 0,
      color: ZONE_COLORS[index] || chartColors.gray
    }))

    if (!normalizedSteps.value.length || isAbsoluteScale.value) return distribution

    normalizedSteps.value.forEach((step: any) => {
      const power = getStepIntensity(step)
      const duration = step.durationSeconds || step.duration || 0

      const planned = getStepTarget(step)?.zone
      const zone =
        typeof planned === 'number'
          ? distribution[Math.min(planned, distribution.length) - 1]
          : distribution[findZoneIndex(power, distribution)]
      if (zone) zone.duration += duration
    })

    return distribution
  })

  // Functions
  function normalizeTarget(
    target: any
  ):
    | { value?: number; range?: { start: number; end: number }; ramp?: boolean; units?: string }
    | undefined {
    if (target === null || target === undefined) return undefined

    if (Array.isArray(target)) {
      if (target.length >= 2) {
        return { range: { start: Number(target[0]) || 0, end: Number(target[1]) || 0 } }
      }
      if (target.length === 1) {
        return { value: Number(target[0]) || 0 }
      }
      return undefined
    }

    if (typeof target === 'number') {
      return { value: target }
    }

    if (typeof target === 'object') {
      if (target.range && typeof target.range === 'object') {
        return {
          range: {
            start: Number(target.range.start) || 0,
            end: Number(target.range.end) || 0
          },
          ramp: target.ramp,
          units: typeof target.units === 'string' ? target.units : target.range.units
        }
      }
      if (target.start !== undefined && target.end !== undefined) {
        return {
          range: {
            start: Number(target.start) || 0,
            end: Number(target.end) || 0
          },
          ramp: target.ramp,
          units: typeof target.units === 'string' ? target.units : undefined
        }
      }
      if (target.value !== undefined) {
        return {
          value: Number(target.value) || 0,
          units: typeof target.units === 'string' ? target.units : undefined
        }
      }
    }

    return undefined
  }

  function normalizeStepTarget(step: any, metric: TargetMetric) {
    const target = normalizeTarget(step[metric])
    if (!target) return step[metric]
    const settings = effectiveSportSettings.value
    const zones = { power: settings?.powerZones, heartRate: settings?.hrZones, pace: null }[metric]
    return toThresholdShare(target, metric, chartTargetRefs.value, zones)
  }

  /** The metric the workout is guided by, or another one where a step does not have it. */
  function getStepMetric(step: any): TargetMetric | undefined {
    const preferred = METRIC_OF_PREFERENCE[chartPreference.value]
    return [preferred, 'power' as const, 'heartRate' as const, 'pace' as const].find(
      (metric) => metric && step?.[metric]
    )
  }

  function getStepTarget(step: any) {
    const metric = getStepMetric(step)
    return metric ? step[metric] : undefined
  }

  function getTargetValue(
    target: { value?: number; range?: { start: number; end: number } } | undefined
  ) {
    if (!target) return undefined
    if (typeof target.value === 'number') return target.value
    if (target.range) return (target.range.start + target.range.end) / 2
    return undefined
  }

  function getStepIntensity(step: any): number {
    return targetMidpoint(getStepTarget(step))
  }

  function formatStepCadence(step: any): string {
    const type = props.workout?.type
    return formatCadenceWithUnit(
      toCanonicalCadence(getStepCadenceMeta(step).value, isRunningCadenceFamily(type)),
      type
    )
  }

  function getStepCadenceMeta(step: any): { value: number; inferred: boolean } {
    const cadenceRangeStart = Number(step?.cadenceRange?.start)
    const cadenceRangeEnd = Number(step?.cadenceRange?.end)
    if (
      Number.isFinite(cadenceRangeStart) &&
      cadenceRangeStart > 0 &&
      Number.isFinite(cadenceRangeEnd) &&
      cadenceRangeEnd > 0
    ) {
      return { value: (cadenceRangeStart + cadenceRangeEnd) / 2, inferred: false }
    }

    const cadenceObjectValue = Number(step?.cadence?.value)
    if (Number.isFinite(cadenceObjectValue) && cadenceObjectValue > 0) {
      return { value: cadenceObjectValue, inferred: false }
    }

    const cadenceObjectStart = Number(step?.cadence?.start)
    const cadenceObjectEnd = Number(step?.cadence?.end)
    if (
      Number.isFinite(cadenceObjectStart) &&
      cadenceObjectStart > 0 &&
      Number.isFinite(cadenceObjectEnd) &&
      cadenceObjectEnd > 0
    ) {
      return { value: (cadenceObjectStart + cadenceObjectEnd) / 2, inferred: false }
    }

    const explicit = Number(step?.cadence)
    if (Number.isFinite(explicit) && explicit > 0) {
      return { value: explicit, inferred: false }
    }

    const intensity = getStepIntensity(step)
    if (step?.type === 'Rest') return { value: 85, inferred: true }
    if (step?.type === 'Cooldown') return { value: 85, inferred: true }
    if (step?.type === 'Warmup') return { value: 88, inferred: true }
    if (intensity >= 0.95) return { value: 90, inferred: true }
    if (intensity >= 0.8) return { value: 88, inferred: true }
    if (intensity >= 0.65) return { value: 90, inferred: true }
    return { value: 85, inferred: true }
  }
  function flattenWorkoutSteps(steps: any[], depth = 0): any[] {
    if (!Array.isArray(steps)) return []

    const flattened: any[] = []

    steps.forEach((step: any) => {
      // Ensure the source step has a STABLE UID for interaction
      // We assign it back to the source object so it persists across re-renders
      if (!step.uid) {
        step.uid = `step-${Math.random().toString(36).substring(7)}`
      }

      const children = Array.isArray(step.steps) ? step.steps : []
      const hasChildren = children.length > 0

      const reps = getStepRepeats(step)
      if (hasChildren) {
        for (let i = 0; i < reps; i++) {
          flattened.push(...flattenWorkoutSteps(children, depth + 1))
        }
        return
      }

      const flat = {
        ...step,
        _depth: depth,
        power: normalizeStepTarget(step, 'power'),
        heartRate: normalizeStepTarget(step, 'heartRate'),
        pace: normalizeStepTarget(step, 'pace')
      }
      if (!(Number(flat.durationSeconds || flat.duration) > 0) && Number(flat.distance) > 0) {
        flat.durationSeconds = estimateDistanceStepSeconds(step, {
          refs: chartTargetRefs.value,
          workoutType: props.workout?.type
        })
      }
      for (let i = 0; i < reps; i++) flattened.push(flat)
    })

    return flattened
  }

  function getStepName(step: any): string {
    return step?.name || t.value(step?.type === 'Rest' ? 'chart_rest' : 'chart_col_step')
  }

  function getStepTypeLabel(step: any): string {
    const label = enumLabel(step?.type)
    return stepTypeRepeatsName(getStepName(step), step?.type, label) ? '' : label
  }

  const stepRowColumns = computed(() =>
    hasRefValue.value
      ? 'grid-cols-[12px_1fr_64px_40px_72px_110px_72px]'
      : 'grid-cols-[12px_1fr_64px_40px_72px_110px]'
  )

  const hasCadence = computed(() =>
    normalizedSteps.value.some((step: any) => !getStepCadenceMeta(step).inferred)
  )

  function getStepIndentStyle(step: any) {
    const depth = Number(step?._depth) || 0
    return depth > 0 ? { paddingLeft: `${Math.min(depth, 5) * 12}px` } : undefined
  }

  function getStepContainerStyle(step: any) {
    if (totalDuration.value === 0) {
      return {
        width: '0%',
        minWidth: '2px'
      }
    }

    const width = ((step.durationSeconds || step.duration || 0) / totalDuration.value) * 100
    return {
      width: `${width}%`,
      minWidth: '2px'
    }
  }

  function getStepRange(step: any) {
    const target = getStepTarget(step)
    return target?.range
  }

  function getStepRangeShadeStyle(step: any) {
    const range = getStepRange(step)
    if (!range) return {}

    const target = getStepTarget(step)
    const maxScale = chartMaxPower.value
    const startH = Math.min(range.start / maxScale, 1) * 100
    const endH = Math.min(range.end / maxScale, 1) * 100

    // Ramp logic: Trapezoid from Start to End
    if (step?.ramp === true || target?.ramp === true) {
      const startY = 100 - startH
      const endY = 100 - endH
      // Polygon: Top-Left (0% startY), Top-Right (100% endY), Bottom-Right (100% 100%), Bottom-Left (0% 100%)
      return {
        height: '100%',
        bottom: '0%',
        backgroundColor: getStepColor(step),
        opacity: 0.8, // More opaque for ramps
        clipPath: `polygon(0% ${startY}%, 100% ${endY}%, 100% 100%, 0% 100%)`
      }
    }

    // Range logic: Stacked Window
    const height = Math.abs(endH - startH)
    const bottom = Math.min(startH, endH)

    return {
      height: `${height}%`,
      bottom: `${bottom}%`,
      backgroundColor: getStepColor(step),
      opacity: 0.3 // Default opacity for ranges
    }
  }

  function getStepBarStyle(step: any) {
    const color = getStepColor(step)
    const maxScale = chartMaxPower.value
    const target = getStepTarget(step)

    if (step?.ramp === true || target?.ramp === true) {
      // Hide standard bar for ramps, as the "Range" element handles the full shape
      return { height: '0%' }
    }

    if (target?.range) {
      // Solid bar to min (base requirement)
      const val = Math.min(target.range.start, target.range.end)
      const height = Math.min(val / maxScale, 1) * 100

      return {
        height: `${height}%`,
        backgroundColor: color
      }
    } else {
      // Flat logic
      const height = Math.min((target?.value || 0) / maxScale, 1) * 100

      return {
        height: `${height}%`,
        backgroundColor: color
      }
    }
  }

  function getZoneSegmentTooltip(zone: any) {
    if (totalDuration.value === 0) {
      return `${zone.longName || zone.name}: ${formatDuration(zone.duration)}`
    }
    const percent = Math.round((zone.duration / totalDuration.value) * 100)
    return `${zone.longName || zone.name}: ${formatDuration(zone.duration)} (${percent}%) (${t.value(`chart_${chartPreference.value}`)})`
  }

  /** The zone a step is planned in, or the one its intensity falls into. */
  function getStepZone(step: any) {
    const zones = zoneDistribution.value
    const planned = getStepTarget(step)?.zone
    if (typeof planned === 'number') return zones[Math.min(planned, zones.length) - 1]
    const intensity = getStepIntensity(step)
    if (isAbsoluteScale.value || !intensity) return undefined
    return zones[findZoneIndex(intensity, zones)]
  }

  const absUnit = computed(() => {
    if (chartPreference.value === 'hr') return 'bpm'
    if (chartPreference.value === 'pace') return ''
    return 'W'
  })

  const paceContext = computed(() => ({
    workoutType: props.workout?.type,
    distanceUnits: distanceUnits.value
  }))
  const paceUnit = computed(() => stepPaceUnit(paceContext.value).label)

  const hasRefValue = computed(() => {
    if (chartPreference.value === 'hr') return !!effectiveSportSettings.value?.lthr
    if (chartPreference.value === 'pace') return !!effectiveSportSettings.value?.thresholdPace
    return !!(effectiveSportSettings.value?.ftp || sportUserFtp.value)
  })

  function getAvgLabel(step: any): string {
    const value = getAvgValue(step)
    return value === '-' ? '-' : `${value} ${absUnit.value}`.trim()
  }

  function getAvgValue(step: any): string | number {
    const target =
      chartPreference.value === 'hr'
        ? step.heartRate
        : chartPreference.value === 'pace'
          ? step.pace
          : step.power
    if (!target || target.approximate || target.absolute) return '-'

    let refValue = 0
    if (chartPreference.value === 'hr') refValue = effectiveSportSettings.value?.lthr || 0
    else if (chartPreference.value === 'pace')
      refValue = effectiveSportSettings.value?.thresholdPace || 0
    else refValue = effectiveSportSettings.value?.ftp || sportUserFtp.value || 0

    if (!refValue) return '-'

    const intensity = target.range ? (target.range.start + target.range.end) / 2 : target.value || 0

    if (chartPreference.value === 'pace') {
      const speedMps = intensity * refValue
      if (!speedMps) return '-'
      return stepPaceTime(speedMps, paceContext.value)!
    }

    return Math.round(intensity * refValue)
  }

  function getStepColor(step: any): string {
    if (isAbsoluteScale.value) return ZONE_COLORS[1]!
    return getStepZone(step)?.color || ZONE_COLORS[0]!
  }

  function formatPowerTarget(step: any): string {
    const target = getStepTarget(step)
    if (!target) return 'N/A'

    const unit =
      (target.units && target.units !== 'ratio' ? target.units : null) ||
      { power: '% FTP', heartRate: '% LTHR', pace: '% Pace' }[getStepMetric(step)!]
    // Ensure there's a space if the unit doesn't start with %
    const displayUnit = unit.startsWith('%') ? unit : ` ${unit}`

    if (typeof target.zone === 'number') return `Z${target.zone}`
    if (target.originalRange && target.originalUnits) {
      return `${Math.round(target.originalRange.start)}-${Math.round(
        target.originalRange.end
      )} ${target.originalUnits}`
    }
    if (typeof target.originalValue === 'number' && target.originalUnits) {
      return `${Math.round(target.originalValue)} ${target.originalUnits}`
    }
    // An imported speed is no share of the threshold
    if (String(target.units || '').toLowerCase() === 'm/s') {
      const speeds = target.range ? [target.range.start, target.range.end] : [target.value || 0]
      return `${speeds.map((speed: number) => formatNumber(speed, 2)).join('-')} m/s`
    }
    if (target.range) {
      return `${Math.round(target.range.start * 100)}-${Math.round(
        target.range.end * 100
      )}${displayUnit}`
    }
    return `${Math.round((target.value || 0) * 100)}${displayUnit}`
  }

  function formatDuration(seconds: number): string {
    return formatCompactDuration(seconds)
  }
</script>

<style scoped>
  .workout-chart-container {
    @apply w-full;
  }
</style>
