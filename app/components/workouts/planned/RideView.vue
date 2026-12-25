<template>
  <div
    :class="[
      'p-4 sm:p-5 transition-colors',
      isBlueprint
        ? 'bg-default border border-default rounded-xl shadow-sm'
        : 'bg-default rounded-xl shadow-sm border border-default'
    ]"
  >
    <div class="flex justify-between items-center mb-4 gap-2">
      <h2 class="text-base font-semibold text-highlighted">{{ t('view_power_profile') }}</h2>
      <WorkoutStructureActions
        :editing="activeTab === 'edit'"
        :can-edit="allowEdit"
        :generating="generating"
        messages
        @add-messages="$emit('add-messages')"
        @view="$emit('view')"
        @adjust="$emit('adjust')"
        @edit="activeTab = activeTab === 'edit' ? 'view' : 'edit'"
        @regenerate="$emit('regenerate')"
      />
    </div>
    <WorkoutChart
      v-model:steps-tab="activeTab"
      :workout="workout"
      :user-ftp="userFtp"
      :sport-settings="sportSettings"
      :allow-edit="allowEdit"
      :saving="saving"
      @save="$emit('save', $event)"
    />
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import WorkoutStructureActions from '~/components/workouts/planned/StructureActions.vue'

  import WorkoutChart from '~/components/workouts/WorkoutChart.vue'

  const { t } = useTranslate('planned-workout')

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

  const emit = defineEmits([
    'add-messages',
    'view',
    'adjust',
    'regenerate',
    'save',
    'update:stepsTab'
  ])

  const activeTab = computed({
    get: () => props.stepsTab || 'view',
    set: (val) => emit('update:stepsTab', val)
  })
</script>
