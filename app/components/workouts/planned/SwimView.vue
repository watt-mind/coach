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
          v-for="(step, index) in workout.structuredWorkout.steps"
          :key="index"
          class="flex items-center p-3 bg-muted rounded-lg"
        >
          <div
            class="w-8 h-8 rounded-full bg-elevated text-info flex items-center justify-center font-semibold text-sm mr-4"
          >
            {{ Number(index) + 1 }}
          </div>
          <div class="flex-1">
            <div class="font-medium">{{ step.name || step.type }}</div>
            <div class="text-sm text-muted">
              <span v-if="step.distance">{{ step.distance }} m</span>
              <span v-else-if="step.durationSeconds || step.duration">{{
                formatDuration(step.durationSeconds || step.duration)
              }}</span>
              <span class="mx-2">•</span>
              <span>{{ step.description || t('view_steady') }}</span>
            </div>
          </div>
        </div>
      </div>
      <div v-else-if="activeTab === 'edit'">
        <WorkoutStepsEditor
          :steps="workout.structuredWorkout?.steps || []"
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
  import WorkoutStructureActions from '~/components/workouts/planned/StructureActions.vue'

  import WorkoutStepsEditor from './WorkoutStepsEditor.vue'

  const { t } = useTranslate('planned-workout')
  const props = defineProps<{
    workout: any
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

  function formatDuration(seconds: number) {
    const mins = Math.floor(seconds / 60)
    return `${mins} min`
  }
</script>
