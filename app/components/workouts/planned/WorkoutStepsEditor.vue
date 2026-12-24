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
            :items="[
              { label: t('steps_metric_power_ftp'), value: 'power' },
              { label: t('steps_metric_hr_lthr'), value: 'hr' },
              { label: t('steps_metric_pace_threshold'), value: 'pace' }
            ]"
            size="xs"
            class="w-36"
            @update:model-value="requestMetricChange"
          />
          <UButton
            color="neutral"
            variant="ghost"
            size="xs"
            icon="i-ph-arrows-clockwise-bold"
            class="font-semibold text-xs"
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
          class="font-semibold text-xs"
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
              :user-ftp="userFtp"
              :sport-settings="sportSettings"
              @remove="removeStep(index)"
              @update:step="updateStep(index, $event)"
              @add-nested="addNestedStep(step)"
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
        class="font-semibold text-xs"
        @click="
          () => {
            void $emit('cancel')
          }
        "
      >
        {{ t('detail_cancel') }}
      </UButton>
      <UButton
        color="primary"
        size="sm"
        class="font-semibold text-xs px-6"
        :loading="saving"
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

  import draggable from 'vuedraggable'
  import { moveItem } from '~/utils/reorder'
  import WorkoutStepRow from './WorkoutStepRow.vue'

  const { t } = useTranslate('planned-workout')

  const props = defineProps<{
    steps: any[]
    userFtp?: number
    sportSettings?: any
    saving?: boolean
    preference?: 'hr' | 'power' | 'pace'
  }>()

  const emit = defineEmits(['save', 'cancel', 'update:steps'])

  const activeMetric = ref<'power' | 'hr' | 'pace'>(
    props.preference || detectBestMetric(props.steps)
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
    const preview = migrateStepsToMetric(editedSteps.value, toMetric, { dryRun: true })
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
    editedSteps.value = migrateStepsToMetric(editedSteps.value, newMetric)
    originalSteps.value = migrateStepsToMetric(originalSteps.value, newMetric)
    if (durationFactor.value !== 1) applyScaling()
    if (previousMetric !== newMetric && !notice) {
      targetPolicyChangeNotice.value = t.value('steps_policy_changed', {
        from: t.value(`steps_metric_upper_${previousMetric}`),
        to: t.value(`steps_metric_upper_${newMetric}`)
      })
    }
  }

  function detectBestMetric(steps: any[]): 'power' | 'hr' | 'pace' {
    for (const step of steps) {
      if (step.heartRate) return 'hr'
      if (step.power) return 'power'
      if (step.pace) return 'pace'
      if (step.steps) {
        const nested = detectBestMetric(step.steps)
        if (nested) return nested
      }
    }
    return 'power'
  }

  const durationFactor = ref(1)
  const originalSteps = ref<any[]>([])
  const editedSteps = ref<any[]>([])

  function generateUid() {
    return crypto.getRandomValues(new Uint32Array(2)).join('-')
  }

  function resolveIntensityPct(target: any, metric: 'power' | 'hr' | 'pace'): number {
    if (!target) return 0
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
    if (units === 'm/s') {
      const threshold = props.sportSettings?.thresholdPace || 0
      return threshold > 0 ? Math.round((val / threshold) * 100) : val
    }

    // Default: assume it's already a ratio (0.75) or percentage (75)
    // If val is 1, it's very likely a ratio (100%) or a zone that missed the units check.
    // However, if we are in this default block, we treat 1 as 100%.
    return val > 3 ? Math.round(val) : Math.round(val * 100)
  }

  function getTargetForMetric(step: any, metric: 'power' | 'hr' | 'pace') {
    if (metric === 'power') return step.power
    if (metric === 'hr') return step.heartRate
    return step.pace
  }

  function isRampRange(step: any, target: any) {
    if (!target?.range) return false
    if (target.ramp === true) return true
    return step?.type === 'Warmup' || step?.type === 'Cooldown'
  }

  // Minutes shown in the duration input; fractions keep short intervals visible.
  function toDurationMin(seconds: number) {
    return Math.round((seconds / 60) * 100) / 100
  }

  function initializeSteps(sourceSteps: any[]) {
    return sourceSteps.map((step) => {
      const s = JSON.parse(JSON.stringify(step)) // Deep copy
      if (!s.uid) s.uid = generateUid()
      const dur = s.durationSeconds || s.duration || 0
      s._durationMin = toDurationMin(dur)

      const target = getTargetForMetric(s, activeMetric.value)

      if (target?.range) {
        s._intensityStartPct = resolveIntensityPct(
          { ...target, value: target.range.start },
          activeMetric.value
        )
        s._intensityEndPct = resolveIntensityPct(
          { ...target, value: target.range.end },
          activeMetric.value
        )
        s._isRamp = isRampRange(s, target)
      } else {
        s._intensityStartPct = resolveIntensityPct(target, activeMetric.value)
        s._intensityEndPct = s._intensityStartPct
        s._isRamp = false
      }

      if (s.steps) s.steps = initializeSteps(s.steps)
      return s
    })
  }

  // Initial load
  originalSteps.value = JSON.parse(JSON.stringify(props.steps))
  editedSteps.value = initializeSteps(originalSteps.value)

  // Watch for external changes if not currently saving
  watch(
    () => props.steps,
    (newSteps) => {
      if (!props.saving) {
        originalSteps.value = JSON.parse(JSON.stringify(newSteps))
        if (durationFactor.value === 1) {
          editedSteps.value = initializeSteps(originalSteps.value)
        }
      }
    },
    { deep: true }
  )

  // Re-initialize steps when external preference changes
  watch(
    () => props.preference,
    (newPref) => {
      if (newPref && newPref !== activeMetric.value) applyMetricChange(newPref, '')
    }
  )

  function migrateStepsToMetric(
    steps: any[],
    metric: 'power' | 'hr' | 'pace',
    options: { dryRun?: boolean } = {}
  ): any[] {
    return steps.map((s) => {
      const news = JSON.parse(JSON.stringify(s))

      // news already has _intensityStartPct and _intensityEndPct from previous edits or initialization
      // We use these numbers to build the new target object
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

      if (news.steps) news.steps = migrateStepsToMetric(news.steps, metric)
      return news
    })
  }

  const totalDuration = computed(() => {
    const calc = (steps: any[]): number => {
      return steps.reduce((acc, s) => {
        const reps = s.reps || 1
        if (s.steps && s.steps.length > 0) return acc + calc(s.steps) * reps
        return acc + (s.durationSeconds || s.duration || 0) * reps
      }, 0)
    }
    return calc(editedSteps.value)
  })

  // Watch editedSteps and emit updated structure for live preview
  watch(
    editedSteps,
    (newVal) => {
      emit('update:steps', cleanForOutput(newVal))
    },
    { deep: true }
  )

  function applyScaling() {
    const factor = durationFactor.value
    editedSteps.value = scaleStepsRecursive(originalSteps.value, factor)
  }

  function scaleStepsRecursive(steps: any[], factor: number): any[] {
    return steps.map((s) => {
      const news = JSON.parse(JSON.stringify(s)) // Deep copy
      if (!news.uid) news.uid = generateUid()

      // Scale duration
      if (s.durationSeconds) news.durationSeconds = Math.round(s.durationSeconds * factor)
      if (s.duration) news.duration = Math.round(s.duration * factor)
      if (s.distance) news.distance = Math.round(s.distance * factor)
      news._durationMin = toDurationMin(news.durationSeconds || news.duration || 0)

      // Initialize internal intensity fields based on selected metric
      const target = getTargetForMetric(s, activeMetric.value)
      if (target?.range) {
        news._intensityStartPct = resolveIntensityPct(
          { ...target, value: target.range.start },
          activeMetric.value
        )
        news._intensityEndPct = resolveIntensityPct(
          { ...target, value: target.range.end },
          activeMetric.value
        )
        news._isRamp = isRampRange(news, target)
      } else {
        news._intensityStartPct = resolveIntensityPct(target, activeMetric.value)
        news._intensityEndPct = news._intensityStartPct
        news._isRamp = false
      }

      if (s.steps) news.steps = scaleStepsRecursive(s.steps, factor)
      return news
    })
  }

  function updateStep(idx: number, updatedStep: any) {
    editedSteps.value[idx] = updatedStep
    if (durationFactor.value === 1) {
      originalSteps.value[idx] = JSON.parse(JSON.stringify(updatedStep))
    }
  }

  function createNewStep(name = t.value('steps_default_new')): any {
    const baseStep = {
      uid: generateUid(),
      type: 'Active',
      name,
      durationSeconds: 300,
      duration: 300,
      _durationMin: 5,
      _intensityStartPct: 70,
      _intensityEndPct: 70,
      _isRamp: false
    }

    const target: any = { value: 0.7 }
    if (activeMetric.value === 'power') {
      return { ...baseStep, power: { ...target, units: '%' } }
    } else if (activeMetric.value === 'hr') {
      return { ...baseStep, heartRate: { ...target, units: 'LTHR' } }
    } else {
      const threshold = Number(props.sportSettings?.thresholdPace || 0)
      if (threshold <= 0) {
        return {
          ...baseStep,
          pace: { metric: 'pace', kind: 'freeform', unresolved: true },
          primaryTarget: 'pace'
        }
      }
      return {
        ...baseStep,
        pace: {
          metric: 'pace',
          kind: 'relative',
          relativeToThreshold: { min: 0.7, max: 0.7 },
          rangeMps: { min: 0.7 * threshold, max: 0.7 * threshold },
          range: { start: 0.7 * threshold, end: 0.7 * threshold },
          units: 'm/s'
        },
        primaryTarget: 'pace'
      }
    }
  }

  function addStep() {
    const newStep = createNewStep()
    editedSteps.value.push(newStep)
    if (durationFactor.value === 1) {
      originalSteps.value.push(JSON.parse(JSON.stringify(newStep)))
    }
  }

  function addStepAfter(idx: number) {
    const newStep = createNewStep()
    editedSteps.value.splice(idx + 1, 0, newStep)
    if (durationFactor.value === 1) {
      originalSteps.value.splice(idx + 1, 0, JSON.parse(JSON.stringify(newStep)))
    }
  }

  function addNestedStep(parent: any) {
    if (!parent.steps) parent.steps = []
    if (!parent.reps) parent.reps = 2
    const newStep = createNewStep(t.value('steps_default_interval'))
    newStep.durationSeconds = 60
    newStep.duration = 60
    newStep._durationMin = 1
    newStep._intensityStartPct = 100
    newStep._intensityEndPct = 100

    // Update metric specific target to 100%
    if (activeMetric.value === 'power') newStep.power.value = 1.0
    else if (activeMetric.value === 'hr') newStep.heartRate.value = 1.0
    else {
      const threshold = Number(props.sportSettings?.thresholdPace || 0)
      if (threshold > 0) {
        newStep.pace = {
          metric: 'pace',
          kind: 'relative',
          relativeToThreshold: { min: 1, max: 1 },
          rangeMps: { min: threshold, max: threshold },
          range: { start: threshold, end: threshold },
          units: 'm/s'
        }
      }
    }

    parent.steps.push(newStep)
  }

  // Edits write to the original steps by position, so these follow the new order.
  function reorderSteps(reordered: any[]) {
    const originals = originalSteps.value
    if (originals.length === editedSteps.value.length) {
      originalSteps.value = reordered.map((step) => originals[editedSteps.value.indexOf(step)])
    }
    editedSteps.value = reordered
  }

  function removeStep(index: number) {
    editedSteps.value.splice(index, 1)
    if (durationFactor.value === 1) {
      originalSteps.value.splice(index, 1)
    }
  }

  function resetSteps() {
    durationFactor.value = 1
    editedSteps.value = initializeSteps(originalSteps.value)
  }

  function cleanForOutput(steps: any[]): any[] {
    return steps.map((s) => {
      // Destructure internal properties to exclude them from output
      // Note: We KEEP 'uid' now as it's used by the chart for interaction
      const { _durationMin, _intensityStartPct, _intensityEndPct, _isRamp, ...rest } = s
      const cleaned: any = { ...rest }
      if (cleaned.steps) cleaned.steps = cleanForOutput(cleaned.steps)
      return cleaned
    })
  }

  function saveChanges() {
    const cleaned = cleanForOutput(editedSteps.value)
    console.log('[StepsEditor] Saving steps. Sample:', cleaned[0])
    emit('save', cleaned)
  }

  function formatDuration(seconds: number) {
    const h = Math.floor(seconds / 3600)
    const m = Math.floor((seconds % 3600) / 60)
    if (h > 0) return `${h}h ${m}m`
    return `${m}m`
  }
</script>
