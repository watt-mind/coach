<template>
  <div class="space-y-6">
    <!-- Header with Scaling & Metric Selection -->
    <div class="bg-muted p-4 rounded-xl border border-default">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
        <div class="flex flex-col">
          <span class="text-xs font-medium text-muted">{{ t('steps_scaling') }}</span>
          <span class="text-sm font-semibold text-primary">{{
            formatDuration(totalDuration)
          }}</span>
        </div>

        <!-- Metric Toggle -->
        <div class="flex items-center gap-2">
          <span class="text-xs font-medium text-muted">{{ t('steps_editing') }}</span>
          <USelect
            :aria-label="t('steps_editing')"
            :model-value="activeMetric"
            :items="metricOptions"
            size="xs"
            class="w-36"
            @update:model-value="requestMetricChange"
          />
          <UButton
            color="neutral"
            variant="ghost"
            size="xs"
            icon="i-ph-arrows-clockwise-bold"
            @click="
              () => {
                void resetSteps()
              }
            "
          >
            {{ t('steps_reset') }}
          </UButton>
        </div>
      </div>

      <USlider
        v-model="durationFactor"
        :aria-label="t('steps_scaling')"
        :min="0.5"
        :max="2"
        :step="0.05"
        class="w-full"
        @update:model-value="applyScaling"
      />
      <div class="flex justify-between text-xs text-muted mt-1 font-medium px-1">
        <span>-50%</span>
        <span>{{ t('steps_original', { percent: Math.round(durationFactor * 100) }) }}</span>
        <span>+100%</span>
      </div>
    </div>

    <!-- Steps Editor List -->
    <div class="space-y-4">
      <div class="flex items-center justify-between px-1">
        <h4 class="text-sm font-semibold text-highlighted">
          {{ t('steps_structure') }}
        </h4>
        <UButton
          color="neutral"
          variant="outline"
          size="xs"
          icon="i-ph-plus-bold"
          @click="
            () => {
              void addStep()
            }
          "
        >
          {{ t('steps_add_root') }}
        </UButton>
      </div>

      <UAlert
        v-if="targetPolicyChangeNotice"
        color="warning"
        icon="i-ph-warning-bold"
        :description="targetPolicyChangeNotice"
        class="mb-3"
      />
      <UModal v-model:open="showMetricConfirm" :title="t('steps_change_metric_title')">
        <template #body>
          <p class="text-sm whitespace-pre-wrap">{{ metricChangeReport }}</p>
        </template>
        <template #footer>
          <div class="flex justify-end gap-2">
            <UButton
              color="neutral"
              variant="outline"
              size="sm"
              @click="
                () => {
                  void cancelMetricChange()
                }
              "
            >
              {{ t('detail_cancel') }}
            </UButton>
            <UButton
              color="primary"
              size="sm"
              @click="
                () => {
                  void confirmMetricChange()
                }
              "
              >{{ t('steps_apply_change') }}</UButton
            >
          </div>
        </template>
      </UModal>
      <div class="space-y-1">
        <draggable
          :model-value="editedSteps"
          item-key="uid"
          handle=".drag-handle"
          ghost-class="opacity-50"
          data-reorder-list
          @update:model-value="reorderSteps"
        >
          <template #item="{ element: step, index }">
            <WorkoutStepRow
              :step="step"
              :index="index"
              :count="editedSteps.length"
              :depth="0"
              :metric="activeMetric"
              :workout-type="workoutType"
              :user-ftp="userFtp"
              :sport-settings="sportSettings"
              @remove="removeStep(index)"
              @update:step="updateStep(index, $event)"
              @add-nested="addNestedStep(index)"
              @add-after="addStepAfter(index)"
              @move="reorderSteps(moveItem(editedSteps, index, $event))"
            />
          </template>
        </draggable>
      </div>
    </div>

    <!-- Footer Actions -->
    <div class="flex justify-end gap-3 pt-4 border-t border-default">
      <UButton
        color="neutral"
        variant="outline"
        size="sm"
        @click="
          () => {
            void cancelEditing()
          }
        "
      >
        {{ t('detail_cancel') }}
      </UButton>
      <UButton
        color="primary"
        size="sm"
        class="px-6"
        :loading="saving"
        :disabled="!editedSteps.length"
        @click="
          () => {
            void saveChanges()
          }
        "
      >
        {{ t('detail_save_structure') }}
      </UButton>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  import { heartRateShareOfThreshold, isMaxHeartRateUnit } from '#shared/heart-rate-units'
  import { withReadUnit } from '#shared/planned-step-reading'
  import { estimateDistanceStepSeconds, markImportedLengths } from '#shared/planned-step-distance'
  import { plannedStepReps } from '#shared/planned-step-traversal'
  import { expandWallRests } from '#shared/planned-wall-rests'
  import { getSupportLevel, normalizeWorkoutSport } from '#shared/workout-support-matrix'

  import draggable from 'vuedraggable'
  import { moveItem } from '~/utils/reorder'
  import { confirmStructureDiscard, hasStructureDraft } from '~/utils/structure-draft'
  import {
    getStepMetric,
    getTargetForMetric,
    getUnconvertibleUnit,
    isWidenedValue
  } from '~/utils/step-target-units'
  import {
    cleanDraftSteps,
    createDraftStep,
    rescaleSteps,
    settleDraftLengths,
    toDurationMin,
    nestDraftStep
  } from '~/utils/workout-step-draft'
  import WorkoutStepRow from './WorkoutStepRow.vue'

  const { t } = useTranslate('planned-workout')

  const props = defineProps<{
    steps: any[]
    userFtp?: number
    sportSettings?: any
    saving?: boolean
    preference?: 'hr' | 'power' | 'pace'
    workoutType?: string | null
    /** The stored steps are as Intervals.icu gave them, which tells how old ones are planned. */
    isImport?: boolean
  }>()

  const emit = defineEmits(['save', 'cancel', 'update:steps'])

  const METRICS = [
    { value: 'power', target: 'power', label: 'steps_metric_power_ftp' },
    { value: 'hr', target: 'heartRate', label: 'steps_metric_hr_lthr' },
    { value: 'pace', target: 'pace', label: 'steps_metric_pace_threshold' }
  ] as const
  /** Whether steps of this sport can have the metric as a target, such as no power on a swim. */
  const isSupportedMetric = ({ target }: (typeof METRICS)[number]) =>
    getSupportLevel(normalizeWorkoutSport(props.workoutType), target, 'editor') !== 'rejected'
  const supportedMetrics = METRICS.filter(isSupportedMetric).map(({ value }) => value)
  const supportedPreference = () =>
    props.preference && supportedMetrics.includes(props.preference) ? props.preference : null

  const activeMetric = ref<'power' | 'hr' | 'pace'>(
    chosenMetric(props.steps) ||
      supportedPreference() ||
      detectBestMetric(props.steps) ||
      (['power', 'pace', 'hr'] as const).find((metric) => supportedMetrics.includes(metric)) ||
      'power'
  )
  // The metric of the stored targets stays in the list, also where the sport does not support it.
  const metricOptions = computed(() =>
    METRICS.filter(
      ({ value }) => supportedMetrics.includes(value) || value === activeMetric.value
    ).map(({ value, label }) => ({ value, label: t.value(label) }))
  )
  const targetPolicyChangeNotice = ref('')
  const showMetricConfirm = ref(false)
  const pendingMetric = ref<'power' | 'hr' | 'pace' | null>(null)
  const metricChangeReport = ref('')

  type MetricChangeSummary = {
    summary: string
    requiresConfirmation: boolean
    converted: number
    retained: number
    unresolved: number
  }

  function buildMetricChangeReport(
    fromMetric: 'power' | 'hr' | 'pace',
    toMetric: 'power' | 'hr' | 'pace'
  ): MetricChangeSummary {
    const preview = migrateStepsToMetric(editedSteps.value, toMetric, fromMetric)
    let converted = 0
    let retained = 0
    let unresolved = 0

    const countTargets = (steps: any[]) => {
      steps.forEach((step) => {
        const targets = [
          { key: 'power', metric: 'power' as const },
          { key: 'heartRate', metric: 'hr' as const },
          { key: 'pace', metric: 'pace' as const }
        ]
        targets.forEach(({ key, metric }) => {
          const target = step?.[key]
          if (!target) return
          if (metric === toMetric) converted += 1
          else if (target.unresolved) unresolved += 1
          else retained += 1
        })
        if (step.steps) countTargets(step.steps)
      })
    }
    countTargets(preview)

    const summary = [
      t.value('steps_report_change', {
        from: t.value(`steps_metric_upper_${fromMetric}`),
        to: t.value(`steps_metric_upper_${toMetric}`)
      }),
      t.value('steps_report_converted', { count: converted }),
      t.value('steps_report_retained', { count: retained }),
      unresolved > 0 ? t.value('steps_report_unresolved', { count: unresolved }) : null
    ]
      .filter(Boolean)
      .join(' ')

    return {
      summary,
      requiresConfirmation: unresolved > 0 || (fromMetric !== toMetric && retained > 0),
      converted,
      retained,
      unresolved
    }
  }

  function requestMetricChange(newMetric: string) {
    if (newMetric !== 'power' && newMetric !== 'hr' && newMetric !== 'pace') return
    if (newMetric === activeMetric.value) return
    const report = buildMetricChangeReport(activeMetric.value, newMetric)
    if (report.requiresConfirmation) {
      pendingMetric.value = newMetric
      metricChangeReport.value = report.summary
      showMetricConfirm.value = true
      return
    }
    applyMetricChange(newMetric, report.summary)
  }

  function confirmMetricChange() {
    if (!pendingMetric.value) return
    applyMetricChange(pendingMetric.value, metricChangeReport.value)
    pendingMetric.value = null
    showMetricConfirm.value = false
  }

  function cancelMetricChange() {
    pendingMetric.value = null
    showMetricConfirm.value = false
  }

  function applyMetricChange(newMetric: 'power' | 'hr' | 'pace', notice: string) {
    const previousMetric = activeMetric.value
    activeMetric.value = newMetric
    targetPolicyChangeNotice.value = notice
    editedSteps.value = settleLengths(
      migrateStepsToMetric(editedSteps.value, newMetric, previousMetric)
    )
    if (previousMetric !== newMetric && !notice) {
      targetPolicyChangeNotice.value = t.value('steps_policy_changed', {
        from: t.value(`steps_metric_upper_${previousMetric}`),
        to: t.value(`steps_metric_upper_${newMetric}`)
      })
    }
  }

  /** The metric that every step naming a primary target has its target in. */
  function chosenMetric(steps: any[]): 'power' | 'hr' | 'pace' | null {
    const found = new Set<'power' | 'hr' | 'pace'>()
    const visit = (nodes: any[]) => {
      for (const step of nodes) {
        const metric = ({ power: 'power', heartRate: 'hr', pace: 'pace' } as const)[
          step.primaryTarget as 'power' | 'heartRate' | 'pace'
        ]
        // The steps of a repeat say what it is made of, not the repeat itself.
        if (step.steps?.length) visit(step.steps)
        else if (metric && getTargetForMetric(step, metric)) found.add(metric)
      }
    }
    visit(steps)
    return found.size === 1 ? [...found][0]! : null
  }

  function detectBestMetric(steps: any[]): 'power' | 'hr' | 'pace' | null {
    for (const step of steps) {
      if (step.heartRate) return 'hr'
      if (step.power) return 'power'
      if (step.pace) return 'pace'
      if (step.steps) {
        const nested = detectBestMetric(step.steps)
        if (nested) return nested
      }
    }
    return null
  }

  const durationFactor = ref(1)
  // The scale the durations in `editedSteps` are written in.
  let appliedFactor = 1
  /** The only draft: every edit and the scaling work on it. */
  const editedSteps = ref<any[]>([])

  function generateUid() {
    return crypto.getRandomValues(new Uint32Array(2)).join('-')
  }

  function resolveIntensityPct(stored: any, metric: 'power' | 'hr' | 'pace'): number {
    if (!stored) return 0
    const target =
      metric === 'pace' ? stored : withReadUnit(stored, metric === 'hr' ? 'heartRate' : 'power')
    const val = target.value ?? 0
    const units = String(target.units || '').toLowerCase()

    // Handle zone-based targets
    if (units.includes('zone')) {
      const zoneIdx = Math.max(1, Math.round(val)) - 1
      let zones = []
      let refValue = 0

      if (metric === 'power') {
        zones = props.sportSettings?.powerZones || []
        refValue = props.sportSettings?.ftp || props.userFtp || 0
      } else if (metric === 'hr') {
        zones = props.sportSettings?.hrZones || []
        refValue = props.sportSettings?.lthr || 0
      } else {
        zones = props.sportSettings?.paceZones || []
        refValue = props.sportSettings?.thresholdPace || 0
      }

      const zone = zones[zoneIdx]
      if (zone && refValue > 0) {
        const midpoint = (Number(zone.min) + Number(zone.max)) / 2
        return Math.round((midpoint / refValue) * 100)
      }
      return 0
    }

    // Handle absolute values (W, BPM, m/s)
    if (units === 'w' || units === 'watts') {
      const ftp = props.sportSettings?.ftp || props.userFtp || 0
      return ftp > 0 ? Math.round((val / ftp) * 100) : val
    }
    if (units === 'bpm') {
      const lthr = props.sportSettings?.lthr || 0
      return lthr > 0 ? Math.round((val / lthr) * 100) : val
    }
    if (metric === 'hr' && isMaxHeartRateUnit(units)) {
      const share = val > 3 ? val / 100 : val
      return Math.round(heartRateShareOfThreshold(share, units, props.sportSettings || {}) * 100)
    }
    if (units === 'm/s') {
      const threshold = props.sportSettings?.thresholdPace || 0
      return threshold > 0 ? Math.round((val / threshold) * 100) : val
    }

    // Default: assume it's already a ratio (0.75) or percentage (75)
    // If val is 1, it's very likely a ratio (100%) or a zone that missed the units check.
    // However, if we are in this default block, we treat 1 as 100%.
    return val > 3 ? Math.round(val) : Math.round(val * 100)
  }

  function isRampRange(step: any, target: any) {
    if (!target?.range) return false
    if (target.ramp === true) return true
    return step?.type === 'Warmup' || step?.type === 'Cooldown'
  }

  /** The values of the intensity inputs for the target of a step. */
  function readIntensity(step: any, metric: 'power' | 'hr' | 'pace') {
    const target = getTargetForMetric(step, metric)
    const toPct = (value: unknown) => resolveIntensityPct({ ...target, value }, metric)
    if (target?.range) {
      const { start, end } = target.range
      if (isWidenedValue(target, step?.type)) {
        const middle = toPct((Number(start) + Number(end)) / 2)
        return { _intensityStartPct: middle, _intensityEndPct: middle, _isRamp: false }
      }
      return {
        _intensityStartPct: toPct(start),
        _intensityEndPct: toPct(end),
        _isRamp: isRampRange(step, target)
      }
    }
    const intensity = resolveIntensityPct(target, metric)
    return { _intensityStartPct: intensity, _intensityEndPct: intensity, _isRamp: false }
  }

  function initializeSteps(sourceSteps: any[]) {
    return sourceSteps.map((step) => {
      const s = JSON.parse(JSON.stringify(step)) // Deep copy
      if (!s.uid) s.uid = generateUid()
      const dur = s.durationSeconds || s.duration || 0
      s._durationMin = toDurationMin(dur)

      // An unresolved target has no value to read, only what the athlete typed.
      if (
        s._intensityStartPct === undefined ||
        !getTargetForMetric(s, getStepMetric(s, activeMetric.value))?.unresolved
      )
        Object.assign(s, readIntensity(s, getStepMetric(s, activeMetric.value)))

      if (s.steps) s.steps = initializeSteps(s.steps)
      return s
    })
  }

  const settleLengths = (steps: any[]) =>
    settleDraftLengths(steps, {
      thresholdPace: props.sportSettings?.thresholdPace,
      workoutType: props.workoutType
    })

  const initialSteps = (steps: any[]) =>
    settleLengths(
      initializeSteps(
        props.isImport ? markImportedLengths({ source: 'INTERVALS_IMPORT', steps }).steps : steps
      )
    )

  editedSteps.value = initialSteps(props.steps)

  const draftText = () => JSON.stringify(cleanDraftSteps(editedSteps.value))
  const initialDraft = draftText()
  onBeforeUnmount(() => {
    hasStructureDraft.value = false
  })

  let emittedSteps: any[] | null = null

  // The parent sends new steps after a reload, and this draft back after an edit in its chart.
  watch(
    () => props.steps,
    (newSteps) => {
      if (props.saving || toRaw(newSteps) === emittedSteps) return
      const isDraft = newSteps.some((step) => step._durationMin !== undefined)
      if (!isDraft) {
        durationFactor.value = 1
        appliedFactor = 1
      }
      editedSteps.value = initialSteps(newSteps)
    }
  )

  // Re-initialize steps when external preference changes
  watch(
    () => props.preference,
    () => {
      const newPref = supportedPreference()
      if (newPref && newPref !== activeMetric.value) applyMetricChange(newPref, '')
    }
  )

  function migrateStepsToMetric(
    steps: any[],
    metric: 'power' | 'hr' | 'pace',
    previous: 'power' | 'hr' | 'pace'
  ): any[] {
    return steps.map((s) => {
      const news = JSON.parse(JSON.stringify(s))
      const from = getStepMetric(s, previous)

      // Without a threshold, an absolute target says nothing about the new metric.
      if (getUnconvertibleUnit(getTargetForMetric(s, from), from, props)) {
        Object.assign(news, readIntensity(s, metric))
        if (news.steps) news.steps = migrateStepsToMetric(news.steps, metric, previous)
        return news
      }
      // A set has no target of its own, only its steps have.
      if (news.steps?.length) {
        news.steps = migrateStepsToMetric(news.steps, metric, previous)
        return news
      }
      if (news._intensityStartPct === undefined) Object.assign(news, readIntensity(s, from))

      // We use the values of the intensity inputs to build the new target object
      const start = (news._intensityStartPct || 0) / 100
      const end = (news._intensityEndPct || 0) / 100
      const isRamp = !!news._isRamp

      const target: any = {}
      if (isRamp || start !== end) {
        target.range = { start, end }
        target.ramp = isRamp
      } else {
        target.value = start
      }

      // Update the correct metric object and CLEAR others to match StepRow logic
      if (metric === 'power') {
        news.power = { ...target, units: '%' }
        news.primaryTarget = 'power'
      } else if (metric === 'hr') {
        news.heartRate = { ...target, units: 'LTHR' }
        news.primaryTarget = 'heartRate'
      } else {
        const threshold = Number(props.sportSettings?.thresholdPace || 0)
        if (threshold <= 0) {
          // Do not manufacture a pace unit when the editor lacks a canonical
          // threshold snapshot; the server will report this as unresolved.
          news.pace = { metric: 'pace', kind: 'freeform', unresolved: true }
        } else if (target.range) {
          news.pace = {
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
          news.pace = {
            metric: 'pace',
            kind: 'relative',
            relativeToThreshold: { min: Number(target.value || 0), max: Number(target.value || 0) },
            rangeMps: { min: value, max: value },
            range: { start: value, end: value },
            units: 'm/s'
          }
        }
        news.primaryTarget = 'pace'
      }

      if (news.steps) news.steps = migrateStepsToMetric(news.steps, metric, previous)
      return news
    })
  }

  const totalDuration = computed(() => {
    const calc = (steps: any[]): number => {
      return steps.reduce((acc, s) => {
        const reps = plannedStepReps(s)
        if (s.steps && s.steps.length > 0) return acc + calc(s.steps) * reps
        const seconds =
          s.durationSeconds ||
          s.duration ||
          estimateDistanceStepSeconds(s, {
            refs: { thresholdPace: Number(props.sportSettings?.thresholdPace || 0) },
            workoutType: props.workoutType
          })
        return acc + seconds * reps
      }, 0)
    }
    const { thresholdPace } = props.sportSettings || {}
    return calc(expandWallRests(editedSteps.value, { thresholdPace }))
  })

  // Watch editedSteps and emit updated structure for live preview
  watch(
    editedSteps,
    (newVal) => {
      emittedSteps = JSON.parse(JSON.stringify(newVal))
      emit('update:steps', emittedSteps)
      hasStructureDraft.value = draftText() !== initialDraft
    },
    { deep: true }
  )

  function applyScaling() {
    editedSteps.value = rescaleSteps(editedSteps.value, appliedFactor, durationFactor.value)
    appliedFactor = durationFactor.value
  }

  function updateStep(idx: number, updatedStep: any) {
    editedSteps.value[idx] = settleLengths([updatedStep])[0]
  }

  function createNewStep(name = t.value('steps_default_new'), durationSeconds = 300, share = 0.7) {
    return createDraftStep({
      uid: generateUid(),
      name,
      metric: activeMetric.value,
      durationSeconds,
      share,
      thresholdPace: props.sportSettings?.thresholdPace
    })
  }

  function addStep() {
    editedSteps.value.push(createNewStep())
  }

  function addStepAfter(idx: number) {
    editedSteps.value.splice(idx + 1, 0, createNewStep())
  }

  function addNestedStep(index: number) {
    editedSteps.value[index] = nestDraftStep(
      editedSteps.value[index],
      createNewStep(t.value('steps_default_interval'), 60, 1),
      generateUid()
    )
  }

  function reorderSteps(reordered: any[]) {
    editedSteps.value = reordered
  }

  function removeStep(index: number) {
    editedSteps.value.splice(index, 1)
  }

  function resetSteps() {
    durationFactor.value = 1
    applyScaling()
  }

  async function cancelEditing() {
    if (await confirmStructureDiscard()) emit('cancel')
  }

  function saveChanges() {
    emit('save', cleanDraftSteps(editedSteps.value))
  }

  function formatDuration(seconds: number) {
    const h = Math.floor(seconds / 3600)
    const m = Math.floor((seconds % 3600) / 60)
    if (h > 0) return `${h}h ${m}m`
    return `${m}m`
  }
</script>
