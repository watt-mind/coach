<template>
  <div class="p-6 space-y-6">
    <!-- Report Type Selection -->
    <div>
      <label class="block text-sm font-medium text-default mb-2">
        {{ t('config_question') }}
      </label>
      <USelect
        v-model="config.dataType"
        :aria-label="t('config_question')"
        :items="dataTypeOptions"
        :placeholder="t('config_select_data_type')"
        value-key="value"
        :ui="{ content: 'min-w-fit' }"
        class="w-full"
      />
      <p class="text-sm text-muted mt-1">
        {{ selectedDataTypeDescription }}
      </p>
    </div>

    <!-- Timeframe Selection -->
    <div>
      <label class="block text-sm font-medium text-default mb-2">
        {{ t('config_timeframe') }}
      </label>
      <URadioGroup
        v-model="config.timeframeType"
        :aria-label="t('config_timeframe')"
        :items="timeframeTypeOptions"
        class="mb-3"
      />

      <!-- Days Selection -->
      <div v-if="config.timeframeType === 'days'">
        <UInput
          v-model.number="config.days"
          type="number"
          min="1"
          max="90"
          :placeholder="t('config_number_of_days')"
          :aria-label="t('config_number_of_days')"
        >
          <template #trailing>
            <span class="text-muted text-sm">{{ t('config_unit_days') }}</span>
          </template>
        </UInput>
        <p class="text-sm text-muted mt-1">
          {{ t('config_analyze_days', { count: config.days || 0 }) }}
        </p>
      </div>

      <!-- Count Selection -->
      <div v-else-if="config.timeframeType === 'count'">
        <UInput
          v-model.number="config.count"
          type="number"
          min="1"
          max="50"
          :aria-label="
            config.dataType === 'workouts'
              ? t('config_number_of_workouts')
              : t('config_number_of_nutrition_days')
          "
          :placeholder="
            config.dataType === 'workouts'
              ? t('config_number_of_workouts')
              : t('config_number_of_nutrition_days')
          "
        >
          <template #trailing>
            <span class="text-muted text-sm">
              {{
                config.dataType === 'workouts' ? t('config_unit_workouts') : t('config_unit_days')
              }}
            </span>
          </template>
        </UInput>
        <p class="text-sm text-muted mt-1">
          {{
            config.dataType === 'workouts'
              ? t('config_analyze_workouts', { count: config.count || 0 })
              : t('config_analyze_nutrition_days', { count: config.count || 0 })
          }}
        </p>
      </div>

      <!-- Date Range Selection -->
      <div v-else-if="config.timeframeType === 'range'">
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="block text-xs text-toned mb-1">{{ t('config_from') }}</label>
            <UInput
              v-model="config.startDate"
              :aria-label="t('config_from')"
              type="date"
              :max="config.endDate || todayDate"
            />
          </div>
          <div>
            <label class="block text-xs text-toned mb-1">{{ t('config_to') }}</label>
            <UInput
              v-model="config.endDate"
              :aria-label="t('config_to')"
              type="date"
              :min="config.startDate"
              :max="todayDate"
            />
          </div>
        </div>
      </div>
    </div>

    <!-- Workout Type Filter (only for workouts) -->
    <div v-if="config.dataType === 'workouts' || config.dataType === 'both'">
      <label class="block text-sm font-medium text-default mb-2">
        {{ t('config_workout_types') }}
      </label>
      <USelect
        v-model="config.workoutTypes"
        :aria-label="t('config_workout_types')"
        :items="workoutTypeOptions"
        multiple
        :placeholder="t('config_all_workout_types')"
        value-key="value"
        :ui="{ content: 'min-w-fit' }"
        class="w-full"
      />
      <p class="text-sm text-muted mt-1">
        {{ t('config_workout_types_help') }}
      </p>
    </div>

    <!-- Report Focus -->
    <div>
      <label class="block text-sm font-medium text-default mb-2">
        {{ t('config_focus') }}
      </label>
      <USelect
        v-model="config.focusArea"
        :aria-label="t('config_focus')"
        :items="focusAreaOptions"
        :placeholder="t('config_focus_general')"
        value-key="value"
        :ui="{ content: 'min-w-fit' }"
        class="w-full"
      />
      <p class="text-sm text-muted mt-1">
        {{ selectedFocusDescription }}
      </p>
    </div>

    <!-- Summary of Configuration -->
    <UAlert
      color="info"
      variant="soft"
      icon="i-ph-info-bold"
      :title="configSummary"
      class="text-sm"
    />

    <!-- Action Buttons -->
    <div class="flex justify-end gap-3 pt-4 border-t border-default">
      <UButton
        color="neutral"
        variant="outline"
        @click="
          () => {
            void emit('close')
          }
        "
      >
        {{ t('select_cancel') }}
      </UButton>
      <UButton
        color="primary"
        :disabled="!isConfigValid"
        @click="
          () => {
            void handleGenerate()
          }
        "
      >
        <UIcon name="i-ph-sparkle-bold" class="w-4 h-4 mr-2" />
        {{ t('config_generate') }}
      </UButton>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('report')
  const { formatDateUTC, getUserLocalDate } = useFormat()

  interface ReportConfig {
    dataType: 'workouts' | 'nutrition' | 'both'
    timeframeType: 'days' | 'count' | 'range' | 'ytd'
    days?: number
    count?: number
    startDate?: string
    endDate?: string
    workoutTypes: string[]
    focusArea: string
  }

  const emit = defineEmits<{
    generate: [config: ReportConfig]
    close: []
  }>()

  const todayDate = computed(() => {
    return getUserLocalDate().toISOString().split('T')[0]
  })

  // Default configuration
  const config = ref<ReportConfig>({
    dataType: 'workouts',
    timeframeType: 'days',
    days: 7,
    count: 3,
    startDate: '',
    endDate: todayDate.value,
    workoutTypes: [],
    focusArea: 'general'
  })

  const dataTypeOptions = computed(() => [
    {
      value: 'workouts',
      label: t.value('config_data_workouts'),
      icon: 'i-ph-chart-bar-bold',
      description: t.value('config_data_workouts_desc')
    },
    {
      value: 'nutrition',
      label: t.value('config_data_nutrition'),
      icon: 'i-ph-fork-knife-bold',
      description: t.value('config_data_nutrition_desc')
    },
    {
      value: 'both',
      label: t.value('config_data_both'),
      icon: 'i-ph-squares-four-bold',
      description: t.value('config_data_both_desc')
    }
  ])

  const timeframeTypeOptions = computed(() => [
    { value: 'days', label: t.value('config_timeframe_days') },
    { value: 'count', label: t.value('config_timeframe_count') },
    { value: 'range', label: t.value('config_timeframe_range') },
    { value: 'ytd', label: t.value('config_timeframe_ytd') }
  ])

  const workoutTypeOptions = computed(() => [
    { value: 'Ride', label: t.value('config_sport_ride') },
    { value: 'Run', label: t.value('config_sport_run') },
    { value: 'Swim', label: t.value('config_sport_swim') },
    { value: 'WeightTraining', label: t.value('config_sport_weights') },
    { value: 'Walk', label: t.value('config_sport_walk') },
    { value: 'VirtualRide', label: t.value('config_sport_virtual_ride') },
    { value: 'Hike', label: t.value('config_sport_hike') },
    { value: 'Yoga', label: t.value('config_sport_yoga') },
    { value: 'Other', label: t.value('config_sport_other') }
  ])

  // English uses the stored sport value in the summary; other languages use the option label.
  const workoutTypeNames = computed<Record<string, string>>(() => ({
    Ride: t.value('config_summary_sport_ride'),
    Run: t.value('config_sport_run'),
    Swim: t.value('config_sport_swim'),
    WeightTraining: t.value('config_summary_sport_weights'),
    Walk: t.value('config_sport_walk'),
    VirtualRide: t.value('config_summary_sport_virtual_ride'),
    Hike: t.value('config_sport_hike'),
    Yoga: t.value('config_sport_yoga'),
    Other: t.value('config_sport_other')
  }))

  const focusAreaOptions = computed(() => [
    {
      value: 'general',
      label: t.value('config_focus_general'),
      icon: 'i-ph-file-text-bold',
      description: t.value('config_focus_general_desc')
    },
    {
      value: 'performance',
      label: t.value('config_focus_performance'),
      icon: 'i-ph-trend-up-bold',
      description: t.value('config_focus_performance_desc')
    },
    {
      value: 'recovery',
      label: t.value('config_focus_recovery'),
      icon: 'i-ph-heart-bold',
      description: t.value('config_focus_recovery_desc')
    },
    {
      value: 'consistency',
      label: t.value('config_focus_consistency'),
      icon: 'i-ph-calendar-blank-bold',
      description: t.value('config_focus_consistency_desc')
    },
    {
      value: 'nutrition',
      label: t.value('config_focus_nutrition'),
      icon: 'i-ph-flask-bold',
      description: t.value('config_focus_nutrition_desc')
    }
  ])

  const selectedDataTypeDescription = computed(() => {
    const option = dataTypeOptions.value.find((opt) => opt.value === config.value.dataType)
    return option?.description || ''
  })

  const selectedFocusDescription = computed(() => {
    const option = focusAreaOptions.value.find((opt) => opt.value === config.value.focusArea)
    return option?.description || ''
  })

  const configSummary = computed(() => {
    const { dataType, timeframeType, days, count, startDate, endDate, workoutTypes } = config.value
    const prefix = `config_summary_${dataType}`
    let summary = t.value(prefix)

    if (timeframeType === 'days' && days) {
      summary = t.value(`${prefix}_days`, { count: days })
    } else if (timeframeType === 'ytd') {
      summary = t.value(`${prefix}_ytd`)
    } else if (timeframeType === 'count' && count) {
      summary = t.value(`${prefix}_count`, { count })
    } else if (timeframeType === 'range' && startDate && endDate) {
      summary = t.value(`${prefix}_range`, {
        from: formatDateUTC(startDate),
        to: formatDateUTC(endDate)
      })
    }

    if (workoutTypes.length > 0) {
      const types = workoutTypes.map((type) => workoutTypeNames.value[type] || type).join(', ')
      summary = t.value('config_summary_filtered', { summary: summary.trimEnd(), types })
    }

    return summary
  })

  const isConfigValid = computed(() => {
    if (config.value.timeframeType === 'days') {
      return config.value.days && config.value.days > 0 && config.value.days <= 90
    } else if (config.value.timeframeType === 'ytd') {
      return true
    } else if (config.value.timeframeType === 'count') {
      return config.value.count && config.value.count > 0 && config.value.count <= 50
    } else if (config.value.timeframeType === 'range') {
      return (
        config.value.startDate &&
        config.value.endDate &&
        config.value.startDate <= config.value.endDate
      )
    }
    return false
  })

  const handleGenerate = () => {
    if (!isConfigValid.value) return
    emit('generate', { ...config.value })
    emit('close')
  }
</script>
