<template>
  <div class="space-y-4">
    <div class="flex items-center justify-between px-1">
      <h2 class="text-xl font-bold text-gray-900 dark:text-white uppercase tracking-tight">
        {{ t('performance_title') }}
      </h2>
      <USelect v-model="period" :items="periodOptions" size="sm" class="w-32 sm:w-36" />
    </div>

    <div v-if="loading" class="flex justify-center py-12">
      <UIcon name="i-heroicons-arrow-path" class="w-8 h-8 animate-spin text-primary-500" />
    </div>

    <div v-else-if="trendsData" class="space-y-6">
      <!-- Score Cards -->
      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
        <ScoreCard
          :title="t('performance_overall')"
          :score="trendsData.summary?.avgOverall"
          icon="i-heroicons-star"
          color="yellow"
          compact
          explanation="Click for AI-generated insights"
          @click="
            () => {
              void $emit(
                'open-modal',
                'Overall Workout Performance',
                trendsData.summary?.avgOverall,
                'yellow'
              )
            }
          "
        />
        <ScoreCard
          :title="t('performance_technical')"
          :score="trendsData.summary?.avgTechnical"
          icon="i-heroicons-cog"
          color="blue"
          compact
          explanation="Click for AI-generated insights"
          @click="
            () => {
              void $emit(
                'open-modal',
                'Technical Execution',
                trendsData.summary?.avgTechnical,
                'blue'
              )
            }
          "
        />
        <ScoreCard
          :title="t('performance_effort')"
          :score="trendsData.summary?.avgEffort"
          icon="i-heroicons-fire"
          color="red"
          compact
          explanation="Click for AI-generated insights"
          @click="
            () => {
              void $emit('open-modal', 'Effort Management', trendsData.summary?.avgEffort, 'red')
            }
          "
        />
        <ScoreCard
          :title="t('performance_pacing')"
          :score="trendsData.summary?.avgPacing"
          icon="i-heroicons-chart-bar"
          color="green"
          compact
          explanation="Click for AI-generated insights"
          @click="
            () => {
              void $emit('open-modal', 'Pacing Strategy', trendsData.summary?.avgPacing, 'green')
            }
          "
        />
        <ScoreCard
          :title="t('detail_fact_execution')"
          :score="trendsData.summary?.avgExecution"
          icon="i-heroicons-check-circle"
          color="purple"
          compact
          explanation="Click for AI-generated insights"
          @click="
            () => {
              void $emit(
                'open-modal',
                'Workout Execution',
                trendsData.summary?.avgExecution,
                'purple'
              )
            }
          "
        />
      </div>

      <!-- Trend Chart and Radar Chart Side by Side -->
      <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div class="lg:col-span-2 space-y-4">
          <h3
            class="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-widest px-1"
          >
            {{ t('performance_trends') }}
          </h3>
          <div class="h-[300px]">
            <TrendChart :data="trendsData.workouts" type="workout" />
          </div>
        </div>

        <div class="lg:col-span-1 space-y-4">
          <h3
            class="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-widest px-1"
          >
            {{ t('performance_balance') }}
          </h3>
          <div class="h-[320px]">
            <RadarChart
              :scores="{
                overall: trendsData.summary?.avgOverall,
                technical: trendsData.summary?.avgTechnical,
                effort: trendsData.summary?.avgEffort,
                pacing: trendsData.summary?.avgPacing,
                execution: trendsData.summary?.avgExecution
              }"
              type="workout"
            />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('workout')
  const props = defineProps<{
    trendsData: any
    loading: boolean
    modelValue: number | string
  }>()

  const emit = defineEmits(['update:modelValue', 'open-modal'])

  const period = computed({
    get: () => props.modelValue,
    set: (val) => emit('update:modelValue', val)
  })

  const periodOptions = [
    { label: '7 Days', value: 7 },
    { label: '14 Days', value: 14 },
    { label: '30 Days', value: 30 },
    { label: '90 Days', value: 90 },
    { label: t.value('index_year_to_date'), value: 'YTD' }
  ]
</script>
