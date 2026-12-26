<template>
  <div class="workout-chart-container">
    <div
      v-if="!workoutData || (activeStepsTab !== 'edit' && !workoutData.steps?.length)"
      class="text-center py-8 text-muted text-sm"
    >
      {{ t('chart_no_data') }}
    </div>

    <div v-else class="space-y-4">
      <!-- Legend -->
      <div class="flex items-center gap-4 text-xs">
        <div>
          <span v-if="isAbsoluteScale" class="text-muted">{{
            chartPreference === 'pace' ? `${t('chart_pace')} (m/s)` : `${t('chart_power')} (W)`
          }}</span>
          <span v-else class="text-muted">{{
            t('chart_intensity', {
              unit:
                chartPreference === 'hr'
                  ? 'LTHR'
                  : chartPreference === 'pace'
                    ? t('chart_pace')
                    : 'FTP'
            })
          }}</span>
        </div>
      </div>

      <!-- Chart -->
      <div class="relative">
        <!-- Y-axis labels -->
        <div class="flex">
          <div
            class="flex flex-col justify-between text-xs text-muted w-8 sm:w-12 pr-1 sm:pr-2 text-right h-[140px] sm:h-[200px]"
          >
            <span v-for="(label, i) in yAxisLabels" :key="i"
              >{{ label }}{{ isAbsoluteScale ? '' : '%' }}</span
            >
          </div>

          <!-- Chart area -->
          <div class="flex-1 relative min-w-0 h-[140px] sm:h-[200px]">
            <!-- Grid lines -->
            <div class="absolute inset-0 flex flex-col justify-between">
              <div v-for="i in 6" :key="i" class="border-t border-default" />
            </div>

            <!-- Intensity bars -->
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
                    <div class="font-semibold">{{ step.name }}</div>
                    <div class="text-2xs opacity-80 mt-1">
                      {{ formatDuration(step.durationSeconds || step.duration || 0) }} @
                      {{ getStepIntensityLabel(step) }}
                      <span v-if="!step.heartRate && !step.power && !step.pace">
                        {{ t('chart_inferred') }}</span
                      >
                    </div>
                    <div v-if="hasRefValue" class="text-2xs opacity-80">
                      <span>{{ getAvgValue(step) }} {{ absUnit }}</span>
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
                      :style="getStepRangeStyle(step)"
                      class="absolute left-0 w-full pointer-events-none border-y border-current/40"
                    />
                    <!-- Primary Target Bar -->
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
          </div>
        </div>

        <!-- X-axis (time) -->
        <div class="flex mt-2 ml-8 sm:ml-12">
          <div class="flex-1 flex justify-between text-xs text-muted">
            <span>0</span>
            <span>{{ formatDuration(totalDuration / 4) }}</span>
            <span>{{ formatDuration(totalDuration / 2) }}</span>
            <span>{{ formatDuration((totalDuration * 3) / 4) }}</span>
            <span>{{ formatDuration(totalDuration) }}</span>
          </div>
        </div>
      </div>

      <!-- Step breakdown -->
      <div class="space-y-2">
        <h3 class="border-b border-default pb-2 mb-4 text-sm font-semibold text-highlighted">
          {{ t('chart_steps_title') }}
        </h3>

        <div v-if="activeStepsTab === 'view'">
          <div
            class="hidden sm:grid items-center gap-4 px-2 text-xs font-medium text-muted"
            :style="{ gridTemplateColumns: stepTableGridTemplate }"
          >
            <div />
            <div>{{ t('chart_col_step') }}</div>
            <div
              v-for="column in stepTableColumns"
              :key="column.key"
              class="text-center"
              :class="{ 'text-right': column.align === 'right' }"
            >
              {{ column.label }}
            </div>
          </div>
          <div class="space-y-1">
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
                      :style="{ backgroundColor: getStepColor(getStepIntensity(step)) }"
                    />
                    <span class="text-sm font-medium truncate">{{ step.name }}</span>
                  </div>
                  <div class="text-sm font-semibold text-highlighted flex-shrink-0">
                    {{ formatDuration(step.durationSeconds || step.duration || 0) }}
                  </div>
                </div>
                <div
                  v-if="!showDistanceColumn && getStepEstimatedDistanceLabel(step)"
                  class="text-2xs leading-tight text-muted pl-5"
                >
                  {{ getStepEstimatedDistanceLabel(step) }}
                </div>

                <div class="flex flex-wrap items-center gap-2 text-xs pl-5">
                  <span v-if="getStepTypeLabel(step)" class="text-muted">{{
                    getStepTypeLabel(step)
                  }}</span>
                  <span
                    v-if="showDistanceColumn && getStepDistanceLabel(step)"
                    class="px-1.5 py-0.5 rounded bg-elevated"
                  >
                    {{ getStepDistanceLabel(step) }}
                  </span>
                  <span
                    v-if="showPowerColumn && hasMetricTarget(step.power)"
                    class="px-1.5 py-0.5 rounded bg-elevated"
                  >
                    {{ getPowerLabel(step) }}
                  </span>
                  <span
                    v-if="showHrColumn && hasMetricTarget(step.heartRate)"
                    class="px-1.5 py-0.5 rounded bg-elevated"
                  >
                    {{ getHrZoneLabel(step) }}
                  </span>
                  <span
                    v-if="showPaceColumn && hasMetricTarget(step.pace)"
                    class="px-1.5 py-0.5 rounded bg-elevated"
                  >
                    {{ getPaceLabel(step) }}
                  </span>
                  <span
                    v-if="showCadenceColumn && step.cadence"
                    class="px-1.5 py-0.5 rounded bg-elevated text-info"
                  >
                    {{ formatStepCadence(step.cadence) }}
                  </span>
                  <div
                    v-if="showHrColumn && hasMetricTarget(step.heartRate) && getStepBpmLabel(step)"
                    class="basis-full text-2xs leading-tight text-muted"
                  >
                    {{ getStepBpmLabel(step) }}
                  </div>
                </div>
              </div>

              <!-- Desktop View -->
              <div
                class="hidden sm:grid items-center gap-4"
                :style="{ gridTemplateColumns: stepTableGridTemplate }"
              >
                <div
                  class="w-3 h-3 rounded-full flex-shrink-0 mt-1"
                  :style="{ backgroundColor: getStepColor(getStepIntensity(step)) }"
                />
                <div class="min-w-0">
                  <div class="text-sm font-medium truncate">{{ step.name }}</div>
                  <div v-if="getStepTypeLabel(step)" class="text-xs text-muted">
                    {{ getStepTypeLabel(step) }}
                  </div>
                </div>
                <div class="text-center">
                  <div class="text-sm font-semibold text-highlighted whitespace-nowrap">
                    {{ formatDuration(step.durationSeconds || step.duration || 0) }}
                  </div>
                  <div
                    v-if="!showDistanceColumn && getStepEstimatedDistanceLabel(step)"
                    class="text-2xs text-muted whitespace-nowrap"
                  >
                    {{ getStepEstimatedDistanceLabel(step) }}
                  </div>
                </div>
                <div
                  v-if="showDistanceColumn"
                  class="text-center text-sm text-muted whitespace-nowrap"
                >
                  <span v-if="getStepDistanceLabel(step)">{{ getStepDistanceLabel(step) }}</span>
                  <span v-else class="text-dimmed">-</span>
                </div>
                <div
                  v-if="showPowerColumn"
                  class="text-center text-sm font-semibold whitespace-nowrap"
                >
                  <span v-if="hasMetricTarget(step.power)">{{ getPowerLabel(step) }}</span>
                  <span v-else class="text-dimmed">-</span>
                </div>
                <div v-if="showHrColumn" class="text-center">
                  <div class="text-sm font-semibold whitespace-nowrap">
                    <span v-if="hasMetricTarget(step.heartRate)">{{ getHrZoneLabel(step) }}</span>
                    <span v-else class="text-dimmed">-</span>
                  </div>
                  <div
                    v-if="hasMetricTarget(step.heartRate) && getStepBpmLabel(step)"
                    class="text-2xs text-muted whitespace-nowrap"
                  >
                    {{ getStepBpmLabel(step) }}
                  </div>
                </div>
                <div
                  v-if="showPaceColumn"
                  class="text-center text-sm font-semibold whitespace-nowrap"
                >
                  <span v-if="hasMetricTarget(step.pace)">{{ getPaceLabel(step) }}</span>
                  <span v-else class="text-dimmed">-</span>
                </div>
                <div
                  v-if="showCadenceColumn"
                  class="text-sm text-info font-semibold text-center whitespace-nowrap"
                >
                  <span v-if="step.cadence">{{ formatStepCadence(step.cadence) }}</span>
                  <span v-else class="text-dimmed">-</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Editor Tab -->
        <div v-else-if="activeStepsTab === 'edit'">
          <WorkoutStepsEditor
            :steps="previewSteps || getStructuredWorkoutPayload(workout)?.steps || []"
            :user-ftp="userFtp"
            :sport-settings="sportSettings"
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
    </div>
  </div>
</template>

<script setup lang="ts">
  import { expandWallRests } from '#shared/planned-wall-rests'
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { useZoneLabel } from '~/composables/useZoneLabel'
  import { chartColors } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'
  import { isSpeedUnit, paceToMps } from '#shared/pace-units'
  import { findZoneIndex, getStepZones } from '~/utils/step-zones'
  import { getStepRepeats } from '~/utils/workout-analytics'
  import { secondsFromDistance, isIntervalsImport } from '#shared/planned-step-distance'
  import { ensureStepUids, moveTargetTop, targetTop } from '~/utils/workout-step-draft'
  import { isZoneTarget, toThresholdShare, type WorkoutTarget } from '~/utils/workout-target-share'
  import { stepTypeRepeatsName } from '~/utils/step-type-label'
  import { formatCompactDuration } from '~/utils/duration'
  import { formatCadenceWithUnit, toCanonicalCadence } from '#shared/cadence'
  import { ZONE_COLORS } from '~/utils/zone-colors'
  import {
    getStructuredWorkoutPayload,
    resolveWorkoutChartSportSettings,
    getWorkoutChartPreference
  } from '~/utils/workoutChartContext'
  import WorkoutStepsEditor from './planned/WorkoutStepsEditor.vue'
  import { enteredPaceText } from '~/utils/step-pace'
  import { convertDistance, formatPace, usesImperialDistance } from '~/utils/metrics'

  const { enumLabel } = useEnumLabel()
  const zoneLabel = useZoneLabel()

  const { t } = useTranslate('workout')

  const props = withDefaults(
    defineProps<{
      workout: any // structuredWorkout JSON
      userFtp?: number
      preference?: 'hr' | 'power' | 'pace'
      sportSettings?: any
      allowEdit?: boolean
      saving?: boolean
      stepsTab?: 'view' | 'edit'
    }>(),
    {
      userFtp: undefined,
      preference: 'power',
      sportSettings: undefined,
      stepsTab: undefined
    }
  )

  const emit = defineEmits(['update:steps', 'save', 'cancel', 'update:stepsTab'])

  const userStore = useUserStore()

  const activeStepsTab = computed({
    get: () => props.stepsTab || 'view',
    set: (val) => emit('update:stepsTab', val)
  })

  // Visual Manipulation State
  const selectedStepUid = ref<string | null>(null)
  const isDragging = ref(false)
  const dragStartStep = ref<any>(null)
  const dragStartY = ref(0)
  const dragStartIntensity = ref(0)
  /** From the share of the threshold the chart draws to the unit the step is written in. */
  const dragFactor = ref(1)
  // The scale stands still during a drag, or the bar would move away from the pointer.
  const dragScale = ref(1)
  const DEBUG_PREFIX = '[WorkoutRunChart]'

  function debugLog(event: string, payload?: Record<string, any>) {
    if (!import.meta.client) return

    const entry = {
      event,
      ...payload,
      timestamp: new Date().toISOString()
    }

    ;(window as any).__workoutRunChartDebug = entry

    if (payload) {
      console.debug(DEBUG_PREFIX, event, entry)
      return
    }

    console.debug(DEBUG_PREFIX, event)
  }

  function cloneDebugValue<T>(value: T): T {
    if (value === undefined) return value
    return JSON.parse(JSON.stringify(value))
  }

  function getPreferredMetricKey(): 'power' | 'heartRate' | 'pace' {
    return chartPreference.value === 'power'
      ? 'power'
      : chartPreference.value === 'hr'
        ? 'heartRate'
        : 'pace'
  }

  function findStepByUid(steps: any[] | null | undefined, uid: string | null): any | null {
    if (!uid || !Array.isArray(steps)) return null

    for (const step of steps) {
      if (step?.uid === uid) return step
      if (Array.isArray(step?.steps)) {
        const nested = findStepByUid(step.steps, uid)
        if (nested) return nested
      }
    }

    return null
  }

  function getSelectedStepDebugSnapshot(uid: string | null) {
    if (!uid) return null

    const sourceSteps =
      previewSteps.value || getStructuredWorkoutPayload(props.workout)?.steps || []
    const sourceStep = findStepByUid(sourceSteps, uid)
    const normalizedStep = normalizedSteps.value.find((step: any) => step.uid === uid) || null
    const preferredMetric = getPreferredMetricKey()
    const renderedTarget =
      normalizedStep?.power || normalizedStep?.heartRate || normalizedStep?.pace || null

    return {
      uid,
      chartPreference: chartPreference.value,
      preferredMetric,
      chartMaxPower: chartMaxPower.value,
      sourceStep: sourceStep
        ? {
            name: sourceStep.name,
            type: sourceStep.type,
            power: cloneDebugValue(sourceStep.power),
            heartRate: cloneDebugValue(sourceStep.heartRate),
            pace: cloneDebugValue(sourceStep.pace)
          }
        : null,
      normalizedStep: normalizedStep
        ? {
            name: normalizedStep.name,
            type: normalizedStep.type,
            intensity: getStepIntensity(normalizedStep),
            range: cloneDebugValue(getStepRange(normalizedStep)),
            preferredTarget: cloneDebugValue(normalizedStep[preferredMetric]),
            renderedTarget: cloneDebugValue(renderedTarget),
            barStyle: cloneDebugValue(getStepBarStyle(normalizedStep)),
            rangeStyle: cloneDebugValue(getStepRangeStyle(normalizedStep)),
            handleBottom: getHandleBottom(normalizedStep)
          }
        : null
    }
  }

  function getPreferredRenderTarget(step: any): WorkoutTarget | null | undefined {
    if (!step) return null

    const orderedMetrics =
      chartPreference.value === 'hr'
        ? (['heartRate', 'pace', 'power'] as const)
        : chartPreference.value === 'pace'
          ? (['pace', 'heartRate', 'power'] as const)
          : (['power', 'heartRate', 'pace'] as const)
    const metric = orderedMetrics.find(
      (key) => step[key] && (typeof step[key].value === 'number' || step[key].range)
    )
    return metric ? toChartTarget(step[metric], metric) : null
  }

  /** Power as a share of FTP. Watts stay as they are for an athlete without one. */
  function toPowerShare(target: any): WorkoutTarget | undefined {
    const power = normalizeTarget(target)
    if (!power) return undefined
    const settings = effectiveSportSettings.value
    const references = {
      ftp: Number(settings?.ftp || props.userFtp || 0),
      lthr: 0,
      maxHr: 0,
      thresholdPace: 0
    }
    return toThresholdShare(power, 'power', references, settings?.powerZones)
  }

  /** The target as a share of the threshold, which is what the axis and the bars show. */
  function toChartTarget(
    target: any,
    metric: 'power' | 'heartRate' | 'pace'
  ): WorkoutTarget | undefined {
    if (metric === 'power') return toPowerShare(target)
    if (metric === 'heartRate') return { ramp: target.ramp, ...normalizeMetricTarget(target, 'hr') }
    return toPaceShare(target)
  }

  /** Pace as a share of the threshold pace. Without one, a written speed stays in m/s. */
  function toPaceShare(target: any): WorkoutTarget | undefined {
    if (!target) return undefined
    const pace = normalizePaceTarget(target)
    const toMps = (value: number) => paceToMps(value, pace?.units)
    if (!(Number(effectiveSportSettings.value?.thresholdPace) > 0)) {
      const absolute = { ramp: target.ramp, units: 'm/s', absolute: true }
      if (pace?.range) {
        const [start, end] = [toMps(pace.range.start), toMps(pace.range.end)]
        if (start && end) return { ...absolute, range: { start, end } }
      } else if (typeof pace?.value === 'number') {
        const value = toMps(pace.value)
        if (value) return { ...absolute, value }
      }
    }
    return { ramp: target.ramp, ...getRelativePaceTarget(target) }
  }

  function getHandleBottom(step: any) {
    const val = getStepIntensity(step)
    return `${Math.min((val / chartMaxPower.value) * 100, 100)}%`
  }

  function handleBarMouseDown(event: MouseEvent, step: any) {
    selectedStepUid.value = step.uid
    debugLog('bar:mousedown', getSelectedStepDebugSnapshot(step.uid) || { uid: step.uid })
  }

  /** The target a drag changes, with its upper end as a share of the threshold and as written. */
  function getDragTarget(step: any) {
    const preferred = getPreferredMetricKey()
    for (const metric of [preferred, 'heartRate', 'pace', 'power'] as const) {
      const target = step?.[metric]
      const written = targetTop(target)
      if (!(written > 0)) continue
      const share = targetTop(toChartTarget(normalizeTarget(target), metric))
      if (share > 0) return { metric, written, share }
    }
    return null
  }

  /** A zone is a whole number and minutes per km run the other way, so neither can be dragged. */
  function canDrag(step: any) {
    if (!props.allowEdit) return false
    const drag = getDragTarget(step)
    const target = drag && step[drag.metric]
    const units = String(target?.units)
    // Dragging scales the value up to go faster, which a time per distance does the other way.
    return !target || !(isZoneTarget(target) || (units.includes('/') && !isSpeedUnit(units)))
  }

  function handleHandleMouseDown(event: MouseEvent, step: any) {
    if (!canDrag(step)) return

    // Auto-switch to edit mode if not already there
    if (activeStepsTab.value !== 'edit') {
      activeStepsTab.value = 'edit'
    }

    isDragging.value = true
    selectedStepUid.value = step.uid
    dragStartStep.value = step
    dragStartY.value = event.clientY
    dragScale.value = chartMaxPower.value
    const target = getDragTarget(step)
    dragStartIntensity.value = target ? target.share : getStepIntensity(step)
    dragFactor.value = target ? target.written / target.share : 1
    debugLog('drag:start', {
      clientY: event.clientY,
      startIntensity: dragStartIntensity.value,
      ...getSelectedStepDebugSnapshot(step.uid)
    })

    // Prevent text selection while dragging
    event.preventDefault()
  }

  function handleGlobalMouseMove(event: MouseEvent) {
    if (!isDragging.value || !dragStartStep.value) return

    const chartEl = (event.currentTarget as HTMLElement).closest('.relative.min-w-0')
    if (!chartEl) return

    const { height } = chartEl.getBoundingClientRect()
    const change = ((dragStartY.value - event.clientY) / height) * dragScale.value
    const newIntensity = Math.max(0.1, dragStartIntensity.value + change)
    const beforeSnapshot = getSelectedStepDebugSnapshot(dragStartStep.value.uid)

    // Ensure we are working on the current session steps
    let sourceSteps = previewSteps.value
    if (!sourceSteps) {
      sourceSteps = JSON.parse(
        JSON.stringify(getStructuredWorkoutPayload(props.workout)?.steps || [])
      )
    }

    if (updateIntensityRecursively(sourceSteps!, dragStartStep.value.uid, newIntensity)) {
      // Trigger reactivity and live preview
      previewSteps.value = [...sourceSteps!]
      debugLog('drag:move', {
        clientY: event.clientY,
        chartHeight: height,
        newIntensity,
        beforeSnapshot,
        afterSourceStep: cloneDebugValue(findStepByUid(sourceSteps, dragStartStep.value.uid))
      })
    } else {
      debugLog('drag:move-missed-step', {
        clientY: event.clientY,
        chartHeight: height,
        newIntensity,
        targetUid: dragStartStep.value.uid
      })
    }
  }

  function handleGlobalMouseUp() {
    if (isDragging.value) {
      debugLog('drag:end', {
        draggedUid: dragStartStep.value?.uid || null,
        previewStepCount: previewSteps.value?.length || 0,
        snapshot: getSelectedStepDebugSnapshot(dragStartStep.value?.uid || selectedStepUid.value)
      })
      isDragging.value = false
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
        const metric = getDragTarget(step)?.metric ?? getPreferredMetricKey()
        const beforeTarget = cloneDebugValue(step[metric])

        if (!targetTop(step[metric])) {
          const unit = metric === 'power' ? '%' : metric === 'heartRate' ? 'LTHR' : 'Pace'
          step[metric] = { units: unit }
        }

        const factor = dragFactor.value
        const top = newValue * factor
        // Watts, bpm and percentages are whole numbers, also where 1 stands for 100%.
        const isShare = factor <= 10 && top <= 3
        const rounded = isShare ? Math.round(top * 100) / 100 : Math.round(top)
        moveTargetTop(step[metric], metric === 'pace' && factor <= 10 ? top : rounded)
        debugLog('step:updateIntensity', {
          uid,
          metric,
          newValue,
          beforeTarget,
          afterTarget: cloneDebugValue(step[metric]),
          siblingTargets: {
            power: cloneDebugValue(step.power),
            heartRate: cloneDebugValue(step.heartRate),
            pace: cloneDebugValue(step.pace)
          }
        })
        found = true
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

  const absUnit = computed(() => {
    if (chartPreference.value === 'hr') return 'bpm'
    if (chartPreference.value === 'pace') return ''
    return 'W'
  })

  const hasRefValue = computed(() => {
    if (chartPreference.value === 'hr') return !!effectiveSportSettings.value?.lthr
    if (chartPreference.value === 'pace') return !!effectiveSportSettings.value?.thresholdPace
    return !!(effectiveSportSettings.value?.ftp || props.userFtp)
  })

  function getAvgValue(step: any): string | number {
    const target = getPreferredRenderTarget(step)
    if (!target) return '-'

    let refValue = 0
    if (chartPreference.value === 'hr') refValue = effectiveSportSettings.value?.lthr || 0
    else if (chartPreference.value === 'pace')
      refValue = effectiveSportSettings.value?.thresholdPace || 0
    else refValue = effectiveSportSettings.value?.ftp || props.userFtp || 0

    if (!refValue) return '-'

    const maxHrPercent = chartPreference.value === 'hr' ? getMaxHrPercent(target) : null
    if (maxHrPercent) {
      const maxHr = Number(effectiveSportSettings.value?.maxHr || 0)
      const percent = maxHrPercent.reduce((sum, value) => sum + value, 0) / maxHrPercent.length
      return maxHr > 0 ? Math.round((percent / 100) * maxHr) : '-'
    }

    const intensity = target.range ? (target.range.start + target.range.end) / 2 : target.value || 0

    if (chartPreference.value === 'pace') {
      const speedMps = intensity * refValue
      if (!speedMps) return '-'
      return formatPace(1000 / speedMps, userStore.profile?.distanceUnits)
    }

    return Math.round(intensity * refValue)
  }

  function getStepIntensity(step: any): number {
    const hr = getTargetValue(normalizeMetricTarget(step.heartRate, 'hr'))
    const pwr = getTargetValue(toPowerShare(step.power))
    const pace = getTargetValue(toPaceShare(step.pace))

    if (chartPreference.value === 'hr' && hr !== undefined) return hr
    if (chartPreference.value === 'pace' && pace !== undefined) return pace
    if (chartPreference.value === 'power' && pwr !== undefined) return pwr

    // Final fallbacks
    return pwr ?? hr ?? pace ?? getInferredIntensity(step)
  }

  // Computed properties
  const workoutData = computed(() => {
    const base = getStructuredWorkoutPayload(props.workout)
    if (activeStepsTab.value === 'edit' && previewSteps.value) {
      return { ...base, steps: previewSteps.value }
    }
    return base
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

  const effectiveSportSettings = computed(() =>
    resolveWorkoutChartSportSettings(props.workout, props.sportSettings)
  )
  const normalizedSteps = computed(() => {
    ensureStepUids(workoutData.value?.steps)
    return flattenWorkoutSteps(
      expandWallRests(workoutData.value?.steps, {
        thresholdPace: props.sportSettings?.thresholdPace
      })
    )
  })

  watch(selectedStepUid, (uid) => {
    if (!uid) return
    debugLog('selection:changed', getSelectedStepDebugSnapshot(uid) || { uid })
  })

  watch(
    () => normalizedSteps.value,
    () => {
      if (!selectedStepUid.value) return
      debugLog('normalizedSteps:updated', getSelectedStepDebugSnapshot(selectedStepUid.value) || {})
    },
    { deep: true }
  )

  watch(
    () => previewSteps.value,
    (steps) => {
      if (!selectedStepUid.value || !steps) return
      debugLog('previewSteps:updated', {
        selectedUid: selectedStepUid.value,
        previewRootCount: steps.length,
        snapshot: getSelectedStepDebugSnapshot(selectedStepUid.value)
      })
    },
    { deep: true }
  )

  function handleStepsUpdate(newSteps: any[]) {
    previewSteps.value = newSteps
    emit('update:steps', newSteps)
  }

  const totalDuration = computed(() => {
    return normalizedSteps.value.reduce(
      (sum: number, step: any) => sum + (step.durationSeconds || step.duration || 0),
      0
    )
  })

  const showDistanceColumn = computed(() =>
    normalizedSteps.value.some((step: any) => hasDistance(step))
  )
  const showPowerColumn = computed(() =>
    normalizedSteps.value.some((step: any) => hasMetricTarget(step.power))
  )
  const showHrColumn = computed(() =>
    normalizedSteps.value.some((step: any) => hasMetricTarget(step.heartRate))
  )
  const showPaceColumn = computed(() =>
    normalizedSteps.value.some((step: any) => hasMetricTarget(step.pace))
  )
  /** A run stores one leg or both, depending on where the step came from. */
  const formatStepCadence = (cadence: unknown) =>
    formatCadenceWithUnit(toCanonicalCadence(Number(cadence), true), 'Run')

  const showCadenceColumn = computed(() =>
    normalizedSteps.value.some((step: any) => Number(step.cadence) > 0)
  )

  const stepTableColumns = computed(() => {
    const columns: Array<{ key: string; label: string; width: string; align?: 'left' | 'right' }> =
      [{ key: 'duration', label: t.value('chart_col_duration'), width: '72px' }]
    if (showDistanceColumn.value)
      columns.push({ key: 'distance', label: t.value('chart_col_distance'), width: '80px' })
    if (showPowerColumn.value)
      columns.push({ key: 'power', label: t.value('chart_power'), width: '120px' })
    if (showHrColumn.value) columns.push({ key: 'hr', label: t.value('chart_hr'), width: '140px' })
    if (showPaceColumn.value)
      columns.push({ key: 'pace', label: t.value('chart_pace'), width: '120px' })
    if (showCadenceColumn.value)
      columns.push({ key: 'cadence', label: t.value('chart_col_cadence'), width: '90px' })
    return columns
  })

  function getStepTypeLabel(step: any): string {
    const label = enumLabel(step?.type)
    return stepTypeRepeatsName(step?.name, step?.type, label) ? '' : label
  }

  const stepTableGridTemplate = computed(() => {
    const widths = ['12px', 'minmax(0, 1fr)', ...stepTableColumns.value.map((col) => col.width)]
    return widths.join(' ')
  })

  const chartMaxPower = computed(() => {
    let maxTarget = 0
    normalizedSteps.value.forEach((step: any) => {
      const range = getStepRange(step)
      if (range) {
        maxTarget = Math.max(maxTarget, range.end)
        return
      }

      maxTarget = Math.max(maxTarget, getStepIntensity(step))
    })
    // Ensure a minimum scale and add a buffer
    return Math.max(1.2, maxTarget * 1.1)
  })

  // Watts and speeds have no share of a threshold that the athlete does not have.
  const isAbsoluteScale = computed(() =>
    normalizedSteps.value.some((step: any) => getPreferredRenderTarget(step)?.absolute)
  )

  const yAxisLabels = computed(() => {
    const labels = []
    const step = chartMaxPower.value / 5
    for (let i = 5; i >= 0; i--) {
      const value = i * step
      if (!isAbsoluteScale.value) labels.push(Math.round(value * 100))
      // A speed in m/s needs its decimal.
      else labels.push(chartMaxPower.value < 20 ? Math.round(value * 10) / 10 : Math.round(value))
    }
    return labels
  })

  const usedZones = computed(() =>
    zoneDistribution.value.filter((zone: { duration: number }) => zone.duration > 0)
  )

  const zoneDistribution = computed(() => {
    const distribution = getStepZones(
      chartPreference.value,
      effectiveSportSettings.value,
      props.userFtp
    ).map((zone, index) => ({
      ...zone,
      longName: zoneLabel(zone.longName) || t.value('chart_zone_number', { number: index + 1 }),
      duration: 0,
      color: ZONE_COLORS[index] || chartColors.gray
    }))

    if (!normalizedSteps.value.length || isAbsoluteScale.value) return distribution

    normalizedSteps.value.forEach((step: any) => {
      const intensity = getStepIntensity(step)
      const duration = step.durationSeconds || step.duration || 0

      // Find zone
      const zone = distribution[findZoneIndex(intensity, distribution)]
      if (zone) zone.duration += duration
    })

    return distribution
  })

  // Functions
  function getZoneSegmentTooltip(zone: any) {
    const percent = Math.round((zone.duration / totalDuration.value) * 100)
    return `${zone.longName || zone.name}: ${formatDuration(zone.duration)} (${percent}%) (${t.value(`chart_${chartPreference.value}`)})`
  }

  /** 0 when unknown: no bpm then follows from a share of the threshold. */
  function getThresholdHeartRate(): number {
    const lthr = Number(effectiveSportSettings.value?.lthr)
    return Number.isFinite(lthr) && lthr > 0 ? lthr : 0
  }

  /** What heart rates are drawn against. Without a threshold only good for the chart. */
  function getHeartRateReference(): number {
    const lthr = getThresholdHeartRate()
    if (lthr) return lthr

    const maxHr = Number(effectiveSportSettings.value?.maxHr)
    if (Number.isFinite(maxHr) && maxHr > 0) return maxHr

    return 200
  }

  /** Heart rate as a share of the threshold, whatever unit it is written in. */
  function toHeartRateShare(target: any): WorkoutTarget | undefined {
    const heartRate = normalizeTarget(target)
    if (!heartRate) return undefined
    const references = {
      ftp: 0,
      lthr: getHeartRateReference(),
      maxHr: Number(effectiveSportSettings.value?.maxHr || 0),
      thresholdPace: 0
    }
    return toThresholdShare(
      heartRate,
      'heartRate',
      references,
      effectiveSportSettings.value?.hrZones
    )
  }

  /** The written percentages of a target given as a share of the maximum heart rate. */
  function getMaxHrPercent(target: any): number[] | null {
    if (target?.originalUnits !== '% max HR') return null
    const { originalRange, originalValue } = target
    return originalRange ? [originalRange.start, originalRange.end] : [originalValue]
  }

  function toNormalizedHeartRate(value: number): number {
    if (!Number.isFinite(value) || value <= 0) return 0
    if (value <= 3) return value
    return value / getHeartRateReference()
  }

  function getHrZoneBoundsByIndex(indexRaw: number): { start: number; end: number } | null {
    const index = Math.max(1, Math.round(indexRaw))
    const zones = Array.isArray(effectiveSportSettings.value?.hrZones)
      ? effectiveSportSettings.value.hrZones
      : []
    const zone = zones[index - 1]
    if (zone && Number.isFinite(Number(zone.min)) && Number.isFinite(Number(zone.max))) {
      return { start: Number(zone.min), end: Number(zone.max) }
    }

    return null
  }

  function getPaceZoneBoundsByIndex(indexRaw: number): { start: number; end: number } | null {
    const index = Math.max(1, Math.round(indexRaw))
    const zones = Array.isArray(effectiveSportSettings.value?.paceZones)
      ? effectiveSportSettings.value.paceZones
      : []
    const zone = zones[index - 1]
    if (zone && Number.isFinite(Number(zone.min)) && Number.isFinite(Number(zone.max))) {
      return { start: Number(zone.min), end: Number(zone.max) }
    }
    return null
  }

  function getPaceZoneIndexFromMps(speedMps: number): number | null {
    const zones = Array.isArray(effectiveSportSettings.value?.paceZones)
      ? effectiveSportSettings.value.paceZones
      : []
    if (!Number.isFinite(speedMps) || speedMps <= 0 || zones.length === 0) return null
    const idx = zones.findIndex((zone: any) => {
      const min = Number(zone?.min)
      const max = Number(zone?.max)
      return Number.isFinite(min) && Number.isFinite(max) && speedMps >= min && speedMps <= max
    })
    return idx >= 0 ? idx + 1 : null
  }

  function paceValueToMps(value: number, units?: string): number | null {
    if (!Number.isFinite(value) || value <= 0) return null
    const normalizedUnits = String(units || '')
      .trim()
      .toLowerCase()
    const thresholdPace = Number(effectiveSportSettings.value?.thresholdPace || 0)

    const absolute = paceToMps(value, normalizedUnits)
    if (absolute !== null) return absolute

    if ((normalizedUnits === 'pace' || normalizedUnits === 'relative') && thresholdPace > 0)
      return value * thresholdPace
    if ((normalizedUnits === '%pace' || normalizedUnits === 'percentpace') && thresholdPace > 0)
      return (value / 100) * thresholdPace

    return null
  }

  function normalizePaceTarget(
    target: { value?: number; range?: { start: number; end: number }; units?: string } | undefined
  ): { value?: number; range?: { start: number; end: number }; units?: string } | undefined {
    if (!target) return undefined
    const units = String((target as any)?.units || '')
      .trim()
      .toLowerCase()

    if (units === '%pace' || units === 'percentpace') {
      if (target.range) {
        return {
          range: {
            start: target.range.start / 100,
            end: target.range.end / 100
          },
          units: 'pace'
        }
      }
      if (typeof target.value === 'number') {
        return {
          value: target.value / 100,
          units: 'pace'
        }
      }
    }

    if (units === 'pace_zone' || units === 'zone') {
      if (target.range) {
        const startZone = getPaceZoneBoundsByIndex(target.range.start)
        const endZone = getPaceZoneBoundsByIndex(target.range.end)
        if (startZone && endZone) {
          return {
            range: {
              start: startZone.start,
              end: endZone.end
            },
            units: 'm/s'
          }
        }
      }
      if (typeof target.value === 'number') {
        const zoneBounds = getPaceZoneBoundsByIndex(target.value)
        if (zoneBounds) {
          return {
            range: {
              start: zoneBounds.start,
              end: zoneBounds.end
            },
            units: 'm/s'
          }
        }
      }
    }

    return target
  }

  function getRelativePaceTarget(
    target: { value?: number; range?: { start: number; end: number }; units?: string } | undefined
  ): { value?: number; range?: { start: number; end: number } } | undefined {
    const normalized = normalizePaceTarget(target)
    if (!normalized) return undefined
    const thresholdPace = Number(effectiveSportSettings.value?.thresholdPace || 0)
    const convert = (value: number) => {
      const speedMps = paceValueToMps(value, normalized.units)
      if (speedMps !== null && thresholdPace > 0) return speedMps / thresholdPace
      if (value > 2) return value / 100
      return value
    }

    if (normalized.range) {
      return {
        range: {
          start: convert(normalized.range.start),
          end: convert(normalized.range.end)
        }
      }
    }

    if (typeof normalized.value === 'number') {
      return { value: convert(normalized.value) }
    }

    return undefined
  }

  function getPaceZoneLabel(
    target: { value?: number; range?: { start: number; end: number }; units?: string } | undefined
  ): string | null {
    const normalized = normalizePaceTarget(target)
    if (!normalized) return null
    const units = String(normalized.units || '')
      .trim()
      .toLowerCase()
    if (units === 'pace_zone' || units === 'zone') {
      const zoneValue =
        typeof normalized.value === 'number'
          ? Math.round(normalized.value)
          : normalized.range
            ? Math.round((normalized.range.start + normalized.range.end) / 2)
            : null
      return zoneValue ? `Z${zoneValue}` : null
    }

    if (units === 'm/s' && normalized.range) {
      const { start, end } = normalized.range
      const paceZones = effectiveSportSettings.value?.paceZones
      const zones: any[] = Array.isArray(paceZones) ? paceZones : []
      const isSame = (limit: unknown, speed: number) => Math.abs(Number(limit) - speed) <= 1e-6
      const first = zones.findIndex((zone) => isSame(zone?.min, start))
      const last = zones.findIndex((zone) => isSame(zone?.max, end))
      if (first >= 0 && last > first) return `Z${first + 1}-${last + 1}`
    }

    const speedMps = normalized.range
      ? (normalized.range.start + normalized.range.end) / 2
      : typeof normalized.value === 'number'
        ? paceValueToMps(normalized.value, normalized.units)
        : null
    if (speedMps === null) return null
    const zoneIdx = getPaceZoneIndexFromMps(speedMps)
    return zoneIdx ? `Z${zoneIdx}` : null
  }

  function normalizeMetricTarget(
    target: { value?: number; range?: { start: number; end: number } } | undefined,
    metric: 'hr' | 'power' | 'pace'
  ): { value?: number; range?: { start: number; end: number }; units?: string } | undefined {
    if (!target) return undefined
    if (metric === 'pace') return normalizePaceTarget(target as any)
    if (metric !== 'hr') return target
    const units = String((target as any)?.units || '')
      .trim()
      .toLowerCase()

    if (units === 'hr_zone' || units === 'zone') {
      if (target.range) {
        const startZone = getHrZoneBoundsByIndex(target.range.start)
        const endZone = getHrZoneBoundsByIndex(target.range.end)
        if (startZone && endZone) {
          return {
            range: {
              start: toNormalizedHeartRate(startZone.start),
              end: toNormalizedHeartRate(endZone.end)
            }
          }
        }
      }
      if (typeof target.value === 'number') {
        const zoneBounds = getHrZoneBoundsByIndex(target.value)
        if (zoneBounds) {
          return {
            range: {
              start: toNormalizedHeartRate(zoneBounds.start),
              end: toNormalizedHeartRate(zoneBounds.end)
            }
          }
        }
      }
    }

    return toHeartRateShare(target)
  }

  function flattenWorkoutSteps(steps: any[], depth = 0): any[] {
    if (!Array.isArray(steps)) return []

    const flattened: any[] = []

    steps.forEach((step: any) => {
      // Ensure the source step has a STABLE UID for interaction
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
        heartRate: normalizeTarget(step.heartRate) || step.heartRate,
        power: normalizeTarget(step.power) || step.power,
        pace: normalizeTarget(step.pace) || step.pace
      }
      if (!(Number(flat.durationSeconds || flat.duration) > 0) && hasDistance(step)) {
        flat.durationSeconds = secondsFromDistance(
          Number(step.distance),
          getPaceSpeedMps(step.pace)
        )
      }
      for (let i = 0; i < reps; i++) flattened.push(flat)
    })

    return flattened
  }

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
        const start = target.range.start !== undefined ? target.range.start : target.range[0]
        const end = target.range.end !== undefined ? target.range.end : target.range[1]
        return {
          range: {
            start: Number(start) || 0,
            end: Number(end) || 0
          },
          ramp: target.ramp,
          units: typeof target.units === 'string' ? target.units : undefined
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

  function getTargetValue(
    target: { value?: number; range?: { start: number; end: number } } | undefined
  ) {
    if (!target) return undefined
    if (typeof target.value === 'number') return target.value
    if (target.range) return (target.range.start + target.range.end) / 2
    return undefined
  }

  function formatTargetLabel(
    target: { value?: number; range?: { start: number; end: number } } | undefined,
    metric: 'hr' | 'power' | 'pace'
  ): string | null {
    if (!target) return null

    if (metric === 'hr') {
      const hrUnits = String((target as any)?.units || '')
        .trim()
        .toLowerCase()
      if (hrUnits === 'hr_zone' || hrUnits === 'zone') {
        if (typeof target.value === 'number') {
          return `Z${Math.round(target.value)} ${t.value('chart_hr')}`
        }
        if (target.range) {
          return `Z${Math.round(target.range.start)}-Z${Math.round(target.range.end)} ${t.value('chart_hr')}`
        }
      }

      const normalized = normalizeMetricTarget(target, 'hr')
      if (!normalized) return null

      const maxHrPercent = getMaxHrPercent(normalized)
      if (maxHrPercent) return `${maxHrPercent.map(Math.round).join('-')}% max HR`

      const { originalUnits, originalRange, originalValue } = normalized as WorkoutTarget
      if (originalUnits === 'bpm' && !getThresholdHeartRate()) {
        const bpm = originalRange ? [originalRange.start, originalRange.end] : [originalValue!]
        return `${bpm.map(Math.round).join('-')} bpm`
      }

      if (normalized.range) {
        return `${Math.round(normalized.range.start * 100)}-${Math.round(normalized.range.end * 100)}% LTHR`
      }
      if (typeof normalized.value === 'number') {
        return `${Math.round(normalized.value * 100)}% LTHR`
      }
      return null
    }

    if (metric === 'power') {
      const power = toPowerShare(target)
      const scale = power?.absolute ? 1 : 100
      const label = (value: number) => Math.round(value * scale)
      const suffix = power?.absolute ? ' W' : '% FTP'
      if (power?.range) return `${label(power.range.start)}-${label(power.range.end)}${suffix}`
      if (typeof power?.value === 'number') return `${label(power.value)}${suffix}`
      return null
    }

    const entered = enteredPaceText(target, {
      workoutType: props.workout?.type,
      distanceUnits: userStore.profile?.distanceUnits,
      paceLabel: t.value('chart_pace')
    })
    if (entered) return entered

    const paceZoneLabel = getPaceZoneLabel(target as any)
    if (paceZoneLabel) return `${paceZoneLabel} ${t.value('chart_pace')}`

    const normalizedPace = normalizeMetricTarget(target as any, 'pace')
    if (!normalizedPace) return null
    if (String(normalizedPace?.units || '').toLowerCase() === 'm/s' && normalizedPace?.range) {
      return `${formatNumber(normalizedPace.range.start, 2)}-${formatNumber(normalizedPace.range.end, 2)} m/s`
    }
    if (
      String(normalizedPace?.units || '').toLowerCase() === 'm/s' &&
      typeof normalizedPace?.value === 'number'
    ) {
      return `${formatNumber(normalizedPace.value, 2)} m/s`
    }

    if (normalizedPace.range) {
      return `${Math.round(normalizedPace.range.start * 100)}-${Math.round(normalizedPace.range.end * 100)}% ${t.value('chart_pace')}`
    }
    if (typeof normalizedPace.value === 'number') {
      return `${Math.round(normalizedPace.value * 100)}% ${t.value('chart_pace')}`
    }
    return null
  }

  function parsePaceToMps(value: number, units?: string): number | null {
    if (!Number.isFinite(value) || value <= 0) return null
    const normalizedUnits = String(units || '')
      .trim()
      .toLowerCase()

    if (normalizedUnits.includes('/km')) {
      const secondsPerKm = value * 60
      return secondsPerKm > 0 ? 1000 / secondsPerKm : null
    }
    if (normalizedUnits === 'm/s') return value
    if (value > 2.5 && value < 8) return value
    return null
  }

  /** The speed a pace target asks for, or null for a step without one. */
  function getPaceSpeedMps(pace: any): number | null {
    const target = normalizePaceTarget(normalizeTarget(pace?.rangeMps) || normalizeTarget(pace))
    const value = getTargetValue(target)
    if (value === undefined) return null
    return paceValueToMps(value, pace?.rangeMps ? 'm/s' : target?.units)
  }

  function estimateStepSpeedMps(step: any): number {
    const thresholdPace = Number(effectiveSportSettings.value?.thresholdPace || 0)

    const paceMid = getTargetValue(normalizeMetricTarget(step.pace, 'pace'))
    if (paceMid !== undefined) {
      const paceMps = paceValueToMps(
        paceMid,
        (normalizeMetricTarget(step.pace, 'pace') as any)?.units
      )
      if (paceMps) return paceMps
    }

    const hrMid = getTargetValue(normalizeMetricTarget(step.heartRate, 'hr'))
    if (hrMid !== undefined && thresholdPace > 0) {
      return Math.max(1.4, Math.min(7.5, Math.max(0.5, Math.min(1.3, hrMid)) * thresholdPace))
    }

    const power = toPowerShare(step.power)
    const powerMid = getTargetValue(power)
    if (powerMid !== undefined && !power?.absolute && thresholdPace > 0) {
      return Math.max(1.4, Math.min(7.5, Math.max(0.5, Math.min(1.4, powerMid)) * thresholdPace))
    }

    return step.type === 'Rest' ? 2.2 : 2.7
  }

  function getStepEstimatedDistanceLabel(step: any): string | null {
    if (hasDistance(step)) return null
    const durationSec = Number(step.durationSeconds || step.duration || 0)
    if (!Number.isFinite(durationSec) || durationSec <= 0) return null
    const meters = Math.max(0, Math.round(durationSec * estimateStepSpeedMps(step)))
    if (meters <= 0) return null
    return `~${formatDistance(meters)} est.`
  }

  function getStepDistanceLabel(step: any): string | null {
    if (hasDistance(step)) return formatDistance(step.distance)
    return getStepEstimatedDistanceLabel(step)
  }

  function hasMetricTarget(target: any): boolean {
    const normalized = normalizeTarget(target)
    if (!normalized) return false
    if (typeof normalized.value === 'number') return true
    return Boolean(normalized.range)
  }

  function hasDistance(step: any): boolean {
    return Number(step?.distance) > 0
  }

  function formatDistance(distance: number): string {
    const meters = Number(distance || 0)
    if (!Number.isFinite(meters) || meters <= 0) return '-'
    if (meters >= 1000) {
      const distanceUnits = userStore.profile?.distanceUnits
      if (usesImperialDistance(distanceUnits)) {
        return `${formatNumber(convertDistance(meters, distanceUnits), 2, { trimZeros: true })} mi`
      }
      if (meters % 1000 === 0) return `${formatNumber(meters / 1000)} km`
      return `${formatNumber(meters / 1000, 1)} km`
    }
    return `${Math.round(meters)} m`
  }

  function getPowerLabel(step: any): string {
    return formatTargetLabel(step.power, 'power') || '-'
  }

  function getPaceLabel(step: any): string {
    return formatTargetLabel(step.pace, 'pace') || '-'
  }

  function getHrZoneLabel(step: any): string {
    const normalized = normalizeMetricTarget(step.heartRate, 'hr')
    const value = getTargetValue(normalized)
    if (value === undefined) return '-'
    const { approximate, originalUnits } = normalized as WorkoutTarget
    // Without the heart rates to place it in a zone, the target is shown as written.
    if (
      approximate ||
      (!getThresholdHeartRate() && (originalUnits || isZoneTarget(step.heartRate)))
    ) {
      return formatTargetLabel(step.heartRate, 'hr') || '-'
    }
    return `${getZoneName(value)} ${t.value('chart_hr')}`
  }

  function getStepRange(step: any) {
    const target = getPreferredRenderTarget(step)
    return target?.range
  }

  function getInferredIntensity(step: any): number {
    const power = getTargetValue(toPowerShare(step.power))
    if (power !== undefined) return power

    const hr = getTargetValue(normalizeMetricTarget(step.heartRate, 'hr'))
    if (hr !== undefined) return hr

    const pace = getTargetValue(normalizeMetricTarget(step.pace, 'pace'))
    if (pace !== undefined) return pace

    if (step?.type === 'Rest') return 0.55
    return 0.75
  }

  function getStepColor(intensity: number): string {
    if (isAbsoluteScale.value) return chartColors.gray
    const zone = zoneDistribution.value[findZoneIndex(intensity, zoneDistribution.value)]
    return zone ? zone.color : chartColors.gray
  }

  function getStepIntensityLabel(step: any): string {
    const targetByMetric: Record<'hr' | 'power' | 'pace', any> = {
      hr: step.heartRate,
      power: step.power,
      pace: step.pace
    }

    const orderedMetrics: ('hr' | 'power' | 'pace')[] =
      chartPreference.value === 'power'
        ? ['power', 'hr', 'pace']
        : chartPreference.value === 'pace'
          ? ['pace', 'hr', 'power']
          : ['hr', 'power', 'pace']

    for (const metric of orderedMetrics) {
      const label = formatTargetLabel(targetByMetric[metric], metric)
      if (label) return label
    }

    const preferenceUnit =
      chartPreference.value === 'hr'
        ? 'LTHR'
        : chartPreference.value === 'pace'
          ? t.value('chart_pace')
          : 'FTP'
    return `${Math.round(getInferredIntensity(step) * 100)}% ${preferenceUnit}`
  }

  function getStepBpmLabel(step: any): string | null {
    const normalized = normalizeMetricTarget(step.heartRate, 'hr')
    if (!normalized) return null

    const maxHrPercent = getMaxHrPercent(normalized)
    if (maxHrPercent) {
      const maxHr = Number(effectiveSportSettings.value?.maxHr || 0)
      if (!(maxHr > 0)) return null
      return `${maxHrPercent.map((percent) => Math.round((percent / 100) * maxHr)).join('-')} bpm`
    }

    // Zone limits and written bpm are heart rates already; a share needs the threshold.
    const { approximate, originalUnits } = normalized as WorkoutTarget
    const isZone = isZoneTarget(step.heartRate)
    if (approximate) return null
    if (!getThresholdHeartRate() && !isZone) return null

    const reference = getHeartRateReference()
    if (normalized.range) {
      const low = Math.round(normalized.range.start * reference)
      const high = Math.round(normalized.range.end * reference)
      return `${low}-${high} bpm`
    }
    if (typeof normalized.value === 'number') {
      return `${Math.round(normalized.value * reference)} bpm`
    }
    return null
  }

  function getStepContainerStyle(step: any) {
    const width = ((step.durationSeconds || step.duration || 0) / totalDuration.value) * 100
    return {
      width: `${width}%`,
      height: '100%',
      minWidth: '2px'
    }
  }

  function getStepRangeStyle(step: any) {
    const range = getStepRange(step)
    if (!range) return {}

    const maxScale = chartMaxPower.value
    const startH = (range.start / maxScale) * 100
    const endH = (range.end / maxScale) * 100

    // Ramp logic: Trapezoid from Start to End
    if (step.power?.ramp || step.heartRate?.ramp || step.pace?.ramp) {
      const startY = 100 - startH
      const endY = 100 - endH
      // Polygon: Top-Left (0% startY), Top-Right (100% endY), Bottom-Right (100% 100%), Bottom-Left (0% 100%)
      return {
        height: '100%',
        bottom: '0%',
        backgroundColor: getStepColor(getStepIntensity(step)),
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
      backgroundColor: getStepColor(getStepIntensity(step)),
      opacity: 0.2 // Default opacity for ranges
    }
  }

  function getStepBarStyle(step: any) {
    const intensity = getStepIntensity(step)
    const range = getStepRange(step)

    if (range && (step.power?.ramp || step.heartRate?.ramp || step.pace?.ramp)) {
      // Hide standard bar for ramps, as the "Range" element handles the full shape
      return { height: '0%' }
    }

    const val = range ? range.start : intensity
    const color = getStepColor(intensity)
    const maxScale = chartMaxPower.value
    const height = (val / maxScale) * 100

    return {
      height: `${height}%`,
      backgroundColor: color
    }
  }

  function getZoneName(intensity: number): string {
    const zone = zoneDistribution.value[findZoneIndex(intensity, zoneDistribution.value)]
    return zone ? zone.name : '-'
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
