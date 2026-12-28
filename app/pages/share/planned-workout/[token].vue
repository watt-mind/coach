<template>
  <div>
    <SharePageState v-if="pending" loading :message="t('workout_loading')" />
    <SharePageState v-else-if="error" :message="error.data?.message || t('planned_invalid_link')" />

    <template v-else-if="workout">
      <SharePageHeader
        :byline="t('planned_shared_by', { name: user?.name || t('common_default_user') })"
        :image="user?.image || null"
        :name="user?.name || t('common_user')"
        :title="workout.title"
      >
        <UBadge color="neutral" variant="subtle">{{ t('planned_badge') }}</UBadge>
        <span>{{ formatDate(workout.date) }}</span>
        <span v-if="workout.type" class="flex items-center gap-2">
          <UiSportIcon :type="workout.type" size="sm" planned />
          {{ activityTypeLabel(workout.type) }}
        </span>
      </SharePageHeader>

      <div class="public-wrap space-y-6 py-6 lg:py-10">
        <div class="rounded-xl border border-default bg-default p-4 sm:p-6 space-y-4">
          <div class="grid grid-cols-2 gap-4 sm:grid-cols-3">
            <UiStatCard
              flat
              :label="t('planned_duration')"
              :value="formatDuration(workout.durationSec)"
            />
            <UiStatCard
              v-if="workout.tss"
              flat
              :label="t('planned_training_stress')"
              :value="Math.round(workout.tss)"
            />
            <UiStatCard
              v-if="workout.workIntensity"
              flat
              :label="t('planned_intensity')"
              :value="`${Math.round(workout.workIntensity * 100)}%`"
            />
          </div>

          <p
            v-if="workout.description && !workout.previewMode"
            class="whitespace-pre-wrap text-sm text-toned"
          >
            {{ workout.description }}
          </p>

          <p v-if="workout.previewMode" class="rounded-lg bg-muted p-4 text-sm text-toned">
            {{ t('planned_preview_note') }}
          </p>

          <div v-if="workout.trainingWeek" class="border-t border-default pt-4">
            <h2 class="mb-2 text-xs font-medium text-muted">{{ t('planned_context') }}</h2>
            <ul class="flex flex-wrap gap-x-4 gap-y-1 text-sm text-default">
              <li v-if="workout.trainingWeek.block?.plan?.goal?.title">
                {{ t('plan_goal', { goal: workout.trainingWeek.block.plan.goal.title }) }}
              </li>
              <li v-if="workout.trainingWeek.block?.name">{{ workout.trainingWeek.block.name }}</li>
              <li v-if="workout.trainingWeek.weekNumber">
                {{ t('plan_week_number', { number: workout.trainingWeek.weekNumber }) }}
              </li>
              <li v-if="workout.trainingWeek.focus || workout.trainingWeek.block?.primaryFocus">
                {{
                  t('plan_focus', {
                    focus:
                      workout.trainingWeek.focus ||
                      enumLabel(workout.trainingWeek.block.primaryFocus)
                  })
                }}
              </li>
            </ul>
          </div>
        </div>

        <div
          v-if="workout.structuredWorkout?.coachInstructions"
          class="rounded-xl border border-default bg-default p-4 sm:p-6"
        >
          <h2 class="text-lg font-semibold text-highlighted">{{ t('planned_coach_advice') }}</h2>
          <p class="mt-2 max-w-3xl whitespace-pre-wrap text-toned">
            {{ workout.structuredWorkout.coachInstructions }}
          </p>
        </div>

        <StrengthView
          v-if="workoutView === 'strength' && hasStructure"
          :workout="workout"
          read-only
        />
        <div
          v-else-if="hasStructure"
          class="rounded-xl border border-default bg-default p-4 sm:p-6"
        >
          <h2 class="text-lg font-semibold text-highlighted mb-4">
            {{
              workoutView === 'ride'
                ? t('planned_power_profile')
                : $t({ key: 'modal_structure', ns: 'planned-workout' })
            }}
          </h2>
          <!-- Keep the workout context so the chart can use its persisted settings snapshot. -->
          <WorkoutRunChart
            v-if="workoutView === 'run'"
            :workout="workout"
            :sport-settings="sportSettings"
            :preference="runPreference"
          />
          <WorkoutChart v-else :workout="workout" :sport-settings="workout.chartThresholds" />
        </div>

        <WorkoutMessagesTimeline
          v-if="workout.structuredWorkout?.messages?.length"
          :workout="workout.structuredWorkout"
          :planned-workout="workout"
        />
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import StrengthView from '~/components/workouts/planned/StrengthView.vue'
  import WorkoutChart from '~/components/workouts/WorkoutChart.vue'
  import WorkoutRunChart from '~/components/workouts/WorkoutRunChart.vue'
  import WorkoutMessagesTimeline from '~/components/workouts/WorkoutMessagesTimeline.vue'
  import { formatCompactDuration } from '~/utils/duration'
  import { plannedWorkoutView } from '~/utils/planned-workout-view'
  import {
    getWorkoutChartPreference,
    resolveWorkoutChartSportSettings
  } from '~/utils/workoutChartContext'

  const { t } = useTranslate('share')
  const { formatLocalizedDate } = useLocalizedDate()
  const { enumLabel, activityTypeLabel } = useEnumLabel()

  definePageMeta({
    layout: 'share'
  })

  const route = useRoute()
  const token = computed(() => String(route.params.token || ''))

  const { data, pending, error } = (await useAsyncData<any>(
    () => `share-resource-${token.value}`,
    async () => {
      const resource = await ($fetch as any)(`/api/share/${token.value}`)
      if (resource?.resourceType !== 'PLANNED_WORKOUT') throw createError({ statusCode: 404 })
      return resource
    },
    { watch: [token] }
  )) as any

  if (import.meta.server && (!data.value?.data || error.value)) {
    const event = useRequestEvent()
    if (event) setResponseStatus(event, error.value?.statusCode ?? 404)
  }

  const workout = computed(() => data.value?.data)
  const user = computed(() => data.value?.user)
  const workoutView = computed(() =>
    plannedWorkoutView(workout.value?.type, workout.value?.structuredWorkout)
  )
  const hasStructure = computed(() => {
    const { steps, exercises, blocks } = workout.value?.structuredWorkout || {}
    return [steps, exercises, blocks].some((part) => part?.length > 0)
  })
  const sportSettings = computed(() =>
    resolveWorkoutChartSportSettings(workout.value, workout.value?.chartThresholds)
  )
  const runPreference = computed(() => {
    const steps: any[] = workout.value?.structuredWorkout?.steps || []
    return getWorkoutChartPreference(workout.value, workout.value?.chartThresholds, {
      hasHr: steps.some((step) => step.heartRate),
      hasPower: steps.some((step) => step.power),
      hasPace: steps.some((step) => step.pace)
    })
  })

  // Meta tags for social sharing
  const pageTitle = computed(() =>
    workout.value
      ? `${t.value('planned_meta_title', { title: workout.value.title })} | Coach Watts`
      : `${t.value('workout_meta_title_fallback')} | Coach Watts`
  )
  const pageDescription = computed(() => {
    if (workout.value) {
      const dateStr = formatDate(workout.value.date)
      return t
        .value('planned_meta_description', {
          type: workout.value.type || '',
          title: workout.value.title,
          date: dateStr
        })
        .substring(0, 160)
    }
    return t.value('planned_meta_description_fallback')
  })

  useHead({
    title: () =>
      workout.value
        ? t.value('planned_meta_title', { title: workout.value.title })
        : t.value('workout_meta_title_fallback'),
    meta: [
      { name: 'description', content: pageDescription },
      { property: 'og:title', content: pageTitle },
      { property: 'og:description', content: pageDescription },
      { property: 'og:type', content: 'article' },
      { name: 'twitter:title', content: pageTitle },
      { name: 'twitter:description', content: pageDescription }
    ]
  })

  function formatDate(d: string | Date) {
    if (!d) return ''
    return formatLocalizedDate(d, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC'
    })
  }

  function formatDuration(seconds: number) {
    if (!seconds) return '-'
    if (seconds < 60) return formatCompactDuration(seconds)
    const hours = Math.floor(seconds / 3600)
    const mins = Math.floor((seconds % 3600) / 60)

    if (hours > 0) {
      return `${hours}h ${mins}m`
    }
    return `${mins}m`
  }
</script>
