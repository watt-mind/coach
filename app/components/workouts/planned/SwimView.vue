<template>
  <div
    :class="[
      'p-4 sm:p-5 transition-colors',
      isBlueprint
        ? 'bg-default border border-default rounded-xl shadow-sm'
        : 'bg-default rounded-xl shadow-sm border border-default'
    ]"
  >
    <div class="flex justify-between items-center mb-4">
      <h2 class="text-base font-semibold text-highlighted">{{ t('view_swim_session') }}</h2>
      <WorkoutStructureActions
        :editing="activeTab === 'edit'"
        :can-edit="allowEdit"
        :generating="generating"
        @view="$emit('view')"
        @adjust="$emit('adjust')"
        @edit="activeTab = activeTab === 'edit' ? 'view' : 'edit'"
        @regenerate="$emit('regenerate')"
      />
    </div>

    <div class="space-y-4">
      <div v-if="activeTab === 'view' && workout.structuredWorkout?.steps" class="space-y-4">
        <div
          v-for="(row, index) in viewRows"
          :key="index"
          class="flex items-center p-3 bg-muted rounded-lg"
          :style="{ marginLeft: `${Math.min(row.depth, 5) * 16}px` }"
        >
          <div
            class="w-8 h-8 rounded-full bg-elevated text-info flex items-center justify-center font-semibold text-sm mr-4"
          >
            {{ index + 1 }}
          </div>
          <div class="flex-1">
            <div class="font-medium">
              <span v-if="row.reps > 1" class="tabular-nums">{{ row.reps }} × </span>
              {{ row.step.name || row.step.type }}
            </div>
            <div v-if="!row.isGroup" class="text-sm text-muted">
              <span v-if="row.step.distance">{{ Math.round(row.step.distance) }} m</span>
              <span v-else-if="row.step.durationSeconds || row.step.duration">{{
                formatCompactDuration(row.step.durationSeconds || row.step.duration)
              }}</span>
              <template v-if="row.pace">
                <span class="mx-2">•</span>
                <span class="tabular-nums">{{ row.pace }}</span>
              </template>
              <template v-if="row.cues">
                <span class="mx-2">•</span>
                <span>{{ row.cues }}</span>
              </template>
              <template v-if="row.step.description || !(row.pace || row.cues)">
                <span class="mx-2">•</span>
                <span>{{ row.step.description || t('view_steady') }}</span>
              </template>
            </div>
            <div v-else-if="row.step.description" class="text-sm text-muted">
              {{ row.step.description }}
            </div>
          </div>
        </div>
      </div>
      <div v-else-if="activeTab === 'edit'">
        <WorkoutStepsEditor
          :steps="workout.structuredWorkout?.steps || []"
          :user-ftp="userFtp"
          :sport-settings="sportSettings"
          :workout-type="workout.type"
          :is-import="isIntervalsImport(workout.structuredWorkout)"
          :saving="saving"
          @save="$emit('save', $event)"
          @cancel="activeTab = 'view'"
        />
      </div>
      <div v-else class="text-center py-8 text-muted">{{ t('view_no_swim_steps') }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { plannedStepReps } from '#shared/planned-step-traversal'
  import {
    cssPaceTarget,
    inferStepSpeedMps,
    isIntervalsImport
  } from '#shared/planned-step-distance'
  import { expandWallRests } from '#shared/planned-wall-rests'
  import { swimStepCues } from '#shared/swim-step-cues'
  import { enteredTargetText } from '~/utils/step-pace'
  import { formatCompactDuration } from '~/utils/duration'
  import WorkoutStructureActions from '~/components/workouts/planned/StructureActions.vue'

  import WorkoutStepsEditor from './WorkoutStepsEditor.vue'

  const { t } = useTranslate('planned-workout')
  const { units: distanceUnits } = useDistanceUnits()
  const props = defineProps<{
    workout: any
    userFtp?: number
    sportSettings?: any
    generating?: boolean
    saving?: boolean
    allowEdit?: boolean
    stepsTab?: 'view' | 'edit'
    isBlueprint?: boolean
  }>()

  const emit = defineEmits(['view', 'adjust', 'regenerate', 'save', 'update:stepsTab'])

  const activeTab = computed({
    get: () => props.stepsTab || 'view',
    set: (val) => emit('update:stepsTab', val)
  })

  const formatSplit = (metersPerSecond: number) => {
    const seconds = Math.round(100 / metersPerSecond)
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  }

  /** The split as it was written, or else the speed of the step as time per 100 m. */
  function stepPace(step: any): string | null {
    const split = String(step.targetSplit || '').trim()
    // The description often names the split already.
    if (split) return String(step.description || '').includes(split) ? null : split

    const css = cssPaceTarget(step, props.sportSettings?.thresholdPace)
    const speeds = css?.rangeMps || step.pace?.rangeMps
    if (speeds?.min > 0 && speeds?.max > 0) {
      const [fast, slow] = [formatSplit(speeds.max), formatSplit(speeds.min)]
      return `${fast === slow ? fast : `${fast}-${slow}`}/100m`
    }
    const refs = { thresholdPace: Number(props.sportSettings?.thresholdPace || 0) }
    const speed = inferStepSpeedMps(step, refs, ['pace'])
    if (speed && speed > 0) return `${formatSplit(speed)}/100m`
    const cssPercent = Number(step.cssPercent)
    if (cssPercent > 0) return `${Math.round(cssPercent > 3 ? cssPercent : cssPercent * 100)}% CSS`
    // Without a threshold pace: the target as it was entered
    return enteredTargetText(step, {
      workoutType: props.workout.type,
      distanceUnits: distanceUnits.value,
      paceLabel: t.value('steps_metric_upper_pace')
    })
  }

  /** Each step once, under the number of times it is done; a group is followed by its steps. */
  function listRows(nodes: any[], depth = 0): any[] {
    return nodes.flatMap((step) => {
      const children = Array.isArray(step.steps) ? step.steps : []
      const row = {
        step,
        depth,
        reps: plannedStepReps(step),
        isGroup: children.length > 0,
        pace: stepPace(step),
        cues: swimStepCues(step, `${step.name || ''} ${step.description || ''}`)
      }
      return [row, ...listRows(children, depth + 1)]
    })
  }

  const viewRows = computed(() =>
    listRows(
      expandWallRests(props.workout.structuredWorkout?.steps, {
        thresholdPace: props.sportSettings?.thresholdPace
      })
    )
  )
</script>
