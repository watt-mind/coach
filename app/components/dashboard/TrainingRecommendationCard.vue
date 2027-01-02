<template>
  <section
    v-if="isOnboarded"
    class="relative rounded-xl border border-default bg-default p-4 sm:p-5"
    data-testid="today-answer"
  >
    <UDropdownMenu :items="moreItems" :content="{ align: 'end' }">
      <UButton
        icon="i-ph-dots-three-bold"
        color="neutral"
        variant="ghost"
        class="absolute right-3 top-3"
        :aria-label="$t({ key: 'navbar_more_actions', ns: 'common' })"
      />
    </UDropdownMenu>

    <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_21rem] lg:gap-8">
      <!-- What to do today -->
      <div v-if="isBusy" class="self-center py-8 text-center text-sm text-muted" role="status">
        <UIcon name="i-ph-circle-notch-bold" class="inline size-5 animate-spin" />
        <p class="mt-2">{{ getLoadingText() }}</p>
        <p
          v-if="recommendationStore.generating || recommendationStore.generatingAdHoc"
          class="mt-1 text-xs"
        >
          {{ t('training_recommendation_loading_time_warning') }}
        </p>
      </div>

      <div v-else-if="ideasPending" class="min-w-0 space-y-4" aria-busy="true">
        <USkeleton class="h-9 w-72 max-w-full" />
        <USkeleton v-for="i in 3" :key="i" class="h-16 w-full" />
        <USkeleton class="h-9 w-64 max-w-full" />
      </div>

      <div v-else class="min-w-0 space-y-5">
        <div v-if="answer" class="max-w-prose space-y-1 pr-8">
          <p v-if="answer.label" class="text-sm font-medium text-muted">{{ answer.label }}</p>
          <h2 class="text-2xl font-semibold text-highlighted sm:text-3xl">{{ answer.title }}</h2>
          <p class="break-words text-base leading-relaxed text-default">{{ answer.text }}</p>
        </div>

        <template v-if="today.adviceApplies">
          <p
            v-if="answer?.text !== recommendation.reasoning"
            class="max-w-prose pr-8 break-words text-base leading-relaxed text-default"
          >
            {{ recommendation.reasoning }}
          </p>

          <div
            v-if="recommendation.analysisJson?.suggested_modifications"
            class="max-w-prose rounded-lg bg-muted p-4"
          >
            <div class="flex items-start justify-between gap-2">
              <h3 class="text-sm font-semibold text-highlighted">
                {{ t('training_recommendation_suggested_modification') }}
              </h3>
              <UBadge
                v-if="recommendation.userAccepted"
                color="success"
                variant="subtle"
                size="sm"
                icon="i-ph-check-bold"
              >
                {{ t('training_recommendation_accepted') }}
              </UBadge>
            </div>
            <p class="mt-1 break-words text-base text-default">
              {{ recommendation.analysisJson.suggested_modifications.description }}
            </p>
            <p v-if="canAccept" class="mt-1 text-sm text-muted">
              {{ t('training_recommendation_proposal_only') }}
            </p>
          </div>

          <p v-if="checkinChangedSinceAdvice" class="text-sm text-muted">
            {{ t('training_recommendation_checkin_changed') }}
          </p>

          <div class="flex flex-wrap items-center gap-2">
            <UButton v-if="canAccept" size="lg" :loading="accepting" @click="handleAccept">
              {{ t('training_recommendation_accept_button') }}
            </UButton>
            <UButton
              size="lg"
              color="neutral"
              variant="outline"
              :icon="
                isRecommendationLocked ? 'i-ph-lock-simple-bold' : 'i-ph-sliders-horizontal-bold'
              "
              :loading="isSyncingForAnalysis"
              @click="handleAnalyzeClick"
            >
              {{ getButtonLabel() }}
            </UButton>
            <UBadge v-if="adviceNote" v-bind="adviceNote" size="sm" />
            <AiFeedback
              v-if="recommendation.llmUsageId"
              class="ml-auto"
              :llm-usage-id="recommendation.llmUsageId"
              :initial-feedback="recommendation.feedback"
              :initial-feedback-text="recommendation.feedbackText"
            />
          </div>
        </template>

        <div v-if="recommendationStore.workoutsFailed" class="space-y-2">
          <p class="pr-8 text-sm text-muted" role="alert">{{ t('today_workout_load_failed') }}</p>
          <UButton
            size="sm"
            color="neutral"
            variant="outline"
            :loading="recommendationStore.loadingWorkout"
            @click="
              () => {
                void recommendationStore.fetchTodayWorkout()
              }
            "
          >
            {{ $t({ key: 'retry', ns: 'common' }) }}
          </UButton>
        </div>

        <div v-if="mainWorkout" class="space-y-4" :class="answer && 'border-t border-default pt-5'">
          <component
            :is="answer ? 'h3' : 'h2'"
            class="flex min-w-0 items-start gap-3"
            :class="!answer && 'pr-8'"
          >
            <UiSportIcon :type="mainWorkout.type" size="lg" />
            <span class="min-w-0">
              <NuxtLink
                :to="workoutLink(mainWorkout)"
                class="break-words font-semibold text-highlighted transition-colors hover:text-primary"
                :class="answer ? 'text-lg' : 'text-xl leading-7 sm:text-3xl sm:leading-9'"
                >{{ mainWorkout.title }}</NuxtLink
              >
              <span class="block text-base font-normal text-muted">{{
                workoutMeta(mainWorkout)
              }}</span>
            </span>
          </component>
          <NuxtLink
            v-if="hasIntensityChart(mainWorkout) && !mainWorkout.completed"
            :to="workoutLink(mainWorkout)"
            tabindex="-1"
            aria-hidden="true"
            class="block"
          >
            <MiniWorkoutChart
              class="h-20 w-full sm:h-36"
              :class="{ 'lg:h-56': !answer }"
              :workout="mainWorkout"
              :sport-settings="getChartSportSettings(mainWorkout)"
              :preference="getChartPreference(mainWorkout)"
            />
          </NuxtLink>
          <ul
            v-if="exercises.length && !mainWorkout.completed"
            class="max-w-md divide-y divide-default"
          >
            <li
              v-for="exercise in exercises"
              :key="exercise.id"
              class="flex items-baseline justify-between gap-4 py-2 text-base"
            >
              <span class="min-w-0 break-words text-default">{{ exercise.name }}</span>
              <span class="shrink-0 tabular-nums text-muted">{{ exercise.amount }}</span>
            </li>
          </ul>
          <p
            v-else-if="showsDescription"
            class="line-clamp-4 max-w-prose whitespace-pre-line break-words text-base text-toned"
          >
            {{ mainWorkout.description }}
          </p>
          <UButton
            v-if="allDone && completedActivity(mainWorkout)"
            :to="workoutLink(mainWorkout)"
            color="neutral"
            variant="outline"
          >
            {{ t('today_see_result') }}
          </UButton>
        </div>

        <div v-else-if="!recommendationStore.workoutsFailed">
          <h2 v-if="!answer" class="pr-8 text-2xl font-semibold text-highlighted sm:text-3xl">
            {{ t('training_recommendation_no_workout') }}
          </h2>
          <UButton
            v-if="isIdeasFolded"
            :class="!answer && 'mt-3'"
            size="lg"
            color="neutral"
            variant="outline"
            icon="i-ph-caret-down-bold"
            @click="
              () => {
                isTrainingAnyway = true
              }
            "
          >
            {{ t('today_ideas_train_anyway') }}
          </UButton>
          <template v-else>
            <template v-if="ideas.length">
              <p class="max-w-prose text-base text-muted" :class="!answer && 'mt-1 pr-8'">
                {{ ideasHint }}
              </p>
              <ul class="mt-2 divide-y divide-default">
                <DashboardWorkoutIdeaRow
                  v-for="idea in ideas"
                  :key="quickAdd.keyOf(idea)"
                  :idea="idea"
                  v-bind="chartProps(idea)"
                  :loading="quickAdd.adding.value === quickAdd.keyOf(idea)"
                  :disabled="quickAdd.adding.value !== null"
                  @add="quickAdd.add(idea)"
                />
              </ul>
            </template>
            <div class="mt-3 flex flex-wrap items-center gap-2">
              <UButton
                color="neutral"
                variant="outline"
                icon="i-ph-books-bold"
                @click="openAddWorkout"
              >
                {{ t('today_ideas_choose') }}
              </UButton>
              <UButton
                color="neutral"
                variant="outline"
                icon="i-ph-sparkle-bold"
                @click="openCreateAdHoc"
              >
                {{ t('today_ideas_create') }}
              </UButton>
              <UButton
                v-if="!isRestAdvised"
                color="neutral"
                variant="ghost"
                :loading="quickAdd.adding.value === 'rest'"
                :disabled="quickAdd.adding.value !== null"
                @click="quickAdd.rest"
              >
                {{ t('today_ideas_rest') }}
              </UButton>
            </div>
          </template>
        </div>

        <div v-if="otherWorkouts.length">
          <h3 class="text-sm font-medium text-muted">{{ t('today_also') }}</h3>
          <ul class="mt-1 divide-y divide-default">
            <li v-for="workout in otherWorkouts" :key="workout.id">
              <NuxtLink
                :to="workoutLink(workout)"
                class="group flex items-center gap-3 py-2.5 text-sm"
              >
                <UiSportIcon :type="workout.type" />
                <span class="min-w-0 flex-1">
                  <span
                    class="block break-words font-medium text-highlighted transition-colors group-hover:text-primary"
                    >{{ workout.title }}</span
                  >
                  <span class="block text-muted">{{ workoutMeta(workout) }}</span>
                </span>
                <UBadge v-if="workout.completed" color="success" variant="subtle" size="sm">
                  {{ t('training_recommendation_done') }}
                </UBadge>
                <UBadge
                  v-else-if="isSkippedWorkout(workout)"
                  color="neutral"
                  variant="subtle"
                  size="sm"
                >
                  {{ t('today_skipped') }}
                </UBadge>
              </NuxtLink>
            </li>
          </ul>
        </div>

        <UButton
          v-if="mayHaveTrained"
          size="lg"
          color="neutral"
          variant="link"
          class="px-0"
          :loading="integrationStore.syncingData"
          @click="$emit('sync')"
        >
          {{ t('training_recommendation_already_trained') }}
        </UButton>
      </div>

      <!-- Am I ready for it -->
      <DashboardReadinessPanel
        :training-ahead="today.clearToTrain && !hasComplaint"
        class="border-t border-default pt-5 lg:border-l lg:border-t-0 lg:pl-8 lg:pr-6 lg:pt-0"
      >
        <div v-if="contextItems.length" class="flex flex-wrap gap-2">
          <button
            v-for="item in contextItems"
            :key="item.id"
            type="button"
            class="inline-flex items-center gap-2 rounded-full border bg-default px-3 py-1.5 text-xs font-medium transition-colors hover:bg-muted"
            :class="contextChipClass(item.sourceType)"
            @click="openRecoveryItem(item)"
          >
            <span
              class="flex size-6 items-center justify-center rounded-full"
              :style="{ backgroundColor: item.color }"
            >
              <UIcon :name="item.icon" class="size-3.5 text-highlighted" />
            </span>
            <span>{{ item.label }}</span>
            <span class="text-2xs font-medium text-muted">{{
              contextSourceLabel(item.sourceType)
            }}</span>
          </button>
        </div>

        <div
          v-if="checkinStore.isCompleted || checkinStore.isPartlyAnswered"
          class="border-t border-default pt-4"
        >
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-sm font-semibold text-highlighted">
              {{ t('training_recommendation_checkin_title') }}
            </h3>
            <UButton
              color="neutral"
              variant="ghost"
              size="xs"
              icon="i-ph-pencil-simple-bold"
              :aria-label="t('training_recommendation_checkin_edit')"
              @click="$emit('open-checkin')"
            />
          </div>
          <ul v-if="checkinAnswers.length" class="mt-1 space-y-0.5 text-sm text-muted">
            <li v-for="item in checkinAnswers" :key="item.text">
              {{ item.text }} <span class="font-medium text-default">{{ item.answer }}</span>
            </li>
          </ul>
          <p v-if="checkinNote" class="mt-1 break-words text-sm text-muted">{{ checkinNote }}</p>
          <p v-if="checkinStore.isPartlyAnswered" class="mt-1 text-sm text-muted">
            {{ t('training_recommendation_checkin_partial') }}
          </p>
        </div>

        <div v-if="nextStep && !isBusy" class="space-y-3 border-t border-default pt-4">
          <div>
            <h3 class="text-base font-semibold text-highlighted">{{ nextStep.title }}</h3>
            <p v-if="nextStep.hint" class="text-sm text-muted">{{ nextStep.hint }}</p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <UButton
              v-if="!checkinStore.isCompleted"
              icon="i-ph-clipboard-text-bold"
              size="lg"
              :color="canAccept ? 'neutral' : 'primary'"
              :variant="canAccept ? 'outline' : 'solid'"
              @click="$emit('open-checkin')"
            >
              {{
                t(
                  checkinStore.isPartlyAnswered
                    ? 'training_recommendation_checkin_finish'
                    : 'training_recommendation_daily_checkin_button'
                )
              }}
            </UButton>
            <template v-else>
              <UButton
                size="lg"
                :icon="isRecommendationLocked ? 'i-ph-lock-simple-bold' : 'i-ph-sparkle-bold'"
                :loading="isSyncingForAnalysis"
                @click="handleAnalyzeClick"
              >
                {{ getButtonLabel() }}
              </UButton>
              <UBadge v-if="adviceNote" v-bind="adviceNote" size="sm" />
            </template>
          </div>
        </div>
      </DashboardReadinessPanel>
    </div>
  </section>

  <DashboardCreateAdHocModal
    v-model:open="showCreateAdHoc"
    :loading="recommendationStore.generatingAdHoc"
    @submit="handleCreateAdHoc"
  />

  <LazyDashboardAddWorkoutModal
    v-if="hasAddWorkoutOpened"
    v-model:open="showAddWorkout"
    :adding="quickAdd.adding.value"
    :key-of="quickAdd.keyOf"
    :chart-props="chartProps"
    @add="addFromDialog"
  />

  <DashboardRefineRecommendationModal
    v-model:open="showRefine"
    :loading="recommendationStore.generating || waitingForProfile"
    :keep-draft="refineUnsent"
    @submit="handleRefine"
  />

  <RecoveryContextSlideover
    :open="isRecoveryContextOpen"
    :item="selectedRecoveryItem"
    :create-mode="isRecoveryCreateMode"
    @update:open="isRecoveryContextOpen = $event"
    @saved="refreshRecoveryContext"
    @deleted="refreshRecoveryContext"
  />
</template>

<script setup lang="ts">
  import { useNow } from '@vueuse/core'
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { useTranslate } from '@tolgee/vue'
  import DashboardCreateAdHocModal from '~/components/dashboard/DashboardCreateAdHocModal.vue'
  import DashboardRefineRecommendationModal from '~/components/dashboard/DashboardRefineRecommendationModal.vue'
  import RecoveryContextSlideover from '~/components/recovery/RecoveryContextSlideover.vue'
  import DashboardWorkoutIdeaRow from '~/components/dashboard/WorkoutIdeaRow.vue'
  import DashboardReadinessPanel from '~/components/dashboard/ReadinessPanel.vue'
  import MiniWorkoutChart from '~/components/workouts/MiniWorkoutChart.vue'
  import { showDashboardProgressToast } from '~/utils/dashboard-progress-toast'
  import { formatCompactDuration } from '~/utils/duration'
  import { planResult } from '~/utils/plan-vs-done'
  import { isSkippedWorkout, todayAnswer } from '~/utils/today-answer'
  import { waitForReport } from '~/utils/wait-for-report'
  import {
    flattenStrengthBlocksToExercises,
    normalizeStrengthBlocks
  } from '~/utils/strengthWorkout'
  import { flattenWorkoutSteps } from '~/utils/workout-analytics'
  import { getDefaultSportSettings, getSportSettingsForActivity } from '~/utils/sportSettings'
  import { formatStressScore } from '~~/shared/training-load'
  import type { WorkoutIdea } from '#shared/today-ideas'
  import type { RecoveryContextItem, RecoveryContextSourceType } from '~/types/recovery-context'

  const { activityTypeLabel } = useEnumLabel()

  /** Strength sessions have sets instead of an intensity over time, so there is nothing to draw. */
  const hasIntensityChart = (workout: any) =>
    workout.type !== 'Rest' &&
    Boolean(workout.structuredWorkout) &&
    !workout.structuredWorkout.exercises?.length &&
    !workout.structuredWorkout.blocks?.length

  const props = defineProps<{
    /** Whether the athlete has checked in is still to come. */
    checkinLoading?: boolean
  }>()
  const { t } = useTranslate('dashboard')
  const { t: tWorkout } = useTranslate('workout')

  /** The latest recorded activity of a planned workout, once there is one. */
  const completedActivity = (workout: any) =>
    (workout.completed && workout.completedWorkouts?.[0]) || null

  const workoutLink = (workout: any) => {
    const activity = completedActivity(workout)
    return activity ? `/workouts/${activity.id}` : `/workouts/planned/${workout.id}`
  }

  /** What is planned, or how it went once it is done. */
  function workoutMeta(workout: any): string {
    if (workout.type === 'Rest') {
      const label = t.value('training_recommendation_rest_day')
      return workout.title === label ? '' : label
    }
    const activity = completedActivity(workout)
    // A plan done in several recordings can't be measured by one of them.
    const whole = workout.completedWorkouts?.length === 1 ? activity : null
    const amounts = whole ?? workout
    const result = workout.unplannedUntil ? null : planResult(workout, whole)
    return [
      amounts.durationSec && formatCompactDuration(Math.round(amounts.durationSec / 60) * 60),
      // A plan with a TSS of 0 has no estimate, unlike a recorded 0.
      (whole || amounts.tss) && formatStressScore(amounts),
      result ? tWorkout.value(`result_${result}`) : activityTypeLabel(workout.type)
    ]
      .filter(Boolean)
      .join(' · ')
  }
  const integrationStore = useIntegrationStore()
  const recommendationStore = useRecommendationStore()
  const userStore = useUserStore()
  const { status: onboardingStatus } = useOnboardingStatus()
  const { handleLockedAction, useOperationLockState } = useQuotaPaywall()
  const {
    locked: isRecommendationLocked,
    lockedTierLabel,
    remainingLabel: recommendationRemainingLabel
  } = useOperationLockState('activity_recommendation')
  const checkinStore = useCheckinStore()
  const { checkProfileStale } = useDataStatus()
  const toast = useToast()
  const { trackRecommendationRequest, trackRecommendationAccept } = useAnalytics()

  const isOnboarded = computed(() => {
    // 1. Check if Intervals is connected (current behavior)
    if (integrationStore.intervalsConnected) return true

    // 2. Check if ANY integration is connected (Authorized Application)
    if ((integrationStore.integrationStatus?.integrations?.length || 0) > 0) return true

    // 3. A plan made by hand needs no connection
    if (recommendationStore.todayWorkouts.length > 0 || onboardingStatus.value?.hasActivePlan)
      return true

    // 4. Check if user has ANY data (Workouts, Nutrition, or Wellness)
    if (
      userStore.dataSyncStatus?.workouts ||
      userStore.dataSyncStatus?.nutrition ||
      userStore.dataSyncStatus?.wellness
    )
      return true

    return false
  })

  const emit = defineEmits(['open-details', 'open-checkin', 'sync', 'schedule-changed'])

  const showCreateAdHoc = ref(false)
  const showRefine = ref(false)
  const accepting = ref(false)
  const isSyncingForAnalysis = ref(false)
  const selectedRecoveryItem = ref<RecoveryContextItem | null>(null)
  const isRecoveryContextOpen = ref(false)
  const isRecoveryCreateMode = ref(false)
  const { activeToday: activeRecoveryItems, refresh: refreshRecoveryContext } = useRecoveryContext(
    computed(() => 14)
  )

  // The check-in has its own place below the numbers.
  const contextItems = computed(() =>
    (activeRecoveryItems.value as RecoveryContextItem[]).filter(
      ({ kind }) => kind !== 'daily_checkin'
    )
  )

  /** Something the athlete logged, or an illness or injury in the calendar: no "ready to train". */
  const hasComplaint = computed(() =>
    contextItems.value.some(
      ({ sourceType, category, label }) =>
        sourceType === 'manual_event' ||
        /\b(sick|ill|illness|injur\w*)\b/i.test(`${category} ${label}`)
    )
  )

  onMounted(async () => {
    if (!recommendationStore.workoutsLoaded && !recommendationStore.loadingWorkout) {
      await recommendationStore.fetchTodayWorkout()
    }
  })

  const checkinAnswers = computed(() =>
    ((checkinStore.currentCheckin?.questions || []) as { text: string; answer?: string }[])
      .filter(({ answer }) => answer)
      .slice(0, 3)
      .map(({ text, answer }) => ({
        text: text.endsWith('?') ? text : `${text}:`,
        answer:
          answer === 'YES'
            ? t.value('daily_checkin_answer_yes')
            : answer === 'NO'
              ? t.value('daily_checkin_answer_no')
              : answer
      }))
  )
  const checkinNote = computed(
    () =>
      checkinStore.currentCheckin?.userNotes ||
      (checkinAnswers.value.length ? '' : t.value('training_recommendation_checkin_submitted'))
  )

  const recommendation = computed(() => recommendationStore.todayRecommendation)

  const checkinChangedSinceAdvice = computed(() => {
    const checkin = checkinStore.currentCheckin
    if (!checkinStore.isCompleted && !checkinStore.isPartlyAnswered) return false
    return (
      recommendation.value?.status === 'COMPLETED' &&
      Date.parse(checkin.updatedAt) > Date.parse(recommendation.value.createdAt)
    )
  })

  const isBusy = computed(
    () =>
      recommendationStore.loading ||
      recommendationStore.workoutsLoaded === false ||
      recommendationStore.generating ||
      recommendationStore.generatingAdHoc ||
      waitingForProfile.value
  )

  const { dayKey } = useAthleteDay()
  const { today: unplanned, loadFailed: ideasFailed, load: loadIdeas } = useTodayIdeas(dayKey.value)

  const isTrainingPlanned = computed(() =>
    recommendationStore.todayWorkouts.some(
      (workout: any) => workout.type !== 'Rest' && !isSkippedWorkout(workout)
    )
  )

  /** Today's plan. Without one, what was recorded anyway takes its place. */
  const dayWorkouts = computed(() => {
    const planned = recommendationStore.todayWorkouts
    const recorded = unplanned.value?.recorded ?? []
    if (isTrainingPlanned.value || !recorded.length) return planned
    return [
      ...recorded.map((workout) => ({
        id: workout.id,
        title: workout.title,
        type: workout.type,
        completed: true,
        completedWorkouts: [workout],
        unplannedUntil: workout.endedAt
      })),
      ...planned.filter(({ type }: any) => type !== 'Rest')
    ]
  })

  const today = computed(() =>
    todayAnswer(dayWorkouts.value, recommendation.value, {
      workoutsKnown: !recommendationStore.workoutsFailed
    })
  )
  const ideas = computed(() =>
    (unplanned.value?.ideas ?? []).map((idea) =>
      idea.source === 'starter'
        ? { ...idea, title: t.value(`today_starter_${idea.type.toLowerCase()}`) }
        : idea
    )
  )
  const ideasPending = computed(
    () =>
      !isTrainingPlanned.value &&
      !recommendationStore.workoutsFailed &&
      !loadIdeas.loaded.value &&
      !ideasFailed.value
  )
  const ideasHint = computed(() =>
    t.value(
      unplanned.value?.easyBecause
        ? `today_ideas_easy_${unplanned.value.easyBecause}`
        : 'today_ideas_hint'
    )
  )

  const isRestAdvised = computed(
    () => today.value.lead === 'decision' && recommendation.value.recommendation === 'rest'
  )
  const isTrainingAnyway = ref(false)
  /** Nobody who should rest, or chose to skip, is asked to train. */
  const isIdeasFolded = computed(
    () =>
      !isTrainingAnyway.value &&
      (isRestAdvised.value ||
        hasComplaint.value ||
        recommendationStore.todayWorkouts.some(isSkippedWorkout))
  )

  const quickAdd = useQuickAdd(
    () => dayKey.value,
    async () => {
      await Promise.all([recommendationStore.fetchTodayWorkout(), loadIdeas.reload()])
      emit('schedule-changed')
    }
  )
  watch(() => recommendationStore.todayWorkouts, quickAdd.forgetShown)
  const showAddWorkout = ref(false)
  const hasAddWorkoutOpened = useOpenedOnce(showAddWorkout)
  function openAddWorkout() {
    showAddWorkout.value = true
  }
  async function addFromDialog(idea: WorkoutIdea) {
    if (await quickAdd.add(idea)) showAddWorkout.value = false
  }
  const chartProps = (workout: any) => ({
    sportSettings: getChartSportSettings(workout),
    chartPreference: getChartPreference(workout)
  })

  watch(useTodayVersion(), () => {
    void refreshRecoveryContext()
    void loadIdeas.reload()
  })
  // New advice can change what fits today
  watch(
    () => recommendationStore.generating,
    (generating) => {
      if (!generating) void loadIdeas.reload()
    }
  )
  const allDone = computed(() => today.value.allDone)

  /** What the card opens with. Without an answer yet, the workout itself is the headline. */
  const answer = computed(() => {
    const { lead } = today.value
    // Without today's workouts it is unknown whether one is planned
    if (!lead || (lead === 'no_workout' && recommendationStore.workoutsFailed)) return null
    if (lead === 'done') {
      return {
        label: '',
        title: t.value('training_recommendation_done_title'),
        text: t.value(
          today.value.main?.unplannedUntil
            ? 'today_done_unplanned_hint'
            : 'training_recommendation_done_hint'
        )
      }
    }
    return {
      label: t.value('training_recommendation_coach_says'),
      // Without a plan for today there is nothing to go ahead with or to change.
      title:
        lead === 'decision'
          ? getRecommendationLabel(recommendation.value.recommendation)
          : t.value('training_recommendation_no_workout'),
      text: recommendation.value.reasoning
    }
  })

  const { getUserLocalTime } = useFormat()

  const mainWorkout = computed(() => today.value.main)
  const MAX_EXERCISES = 6
  const exercises = computed(() => {
    if (!mainWorkout.value || hasIntensityChart(mainWorkout.value)) return []
    return flattenStrengthBlocksToExercises(
      normalizeStrengthBlocks(mainWorkout.value.structuredWorkout)
    )
      .filter(({ name }) => name)
      .slice(0, MAX_EXERCISES)
      .map(({ id, name, sets, reps }) => ({ id, name, amount: reps ? `${sets} × ${reps}` : '' }))
  })
  // A workout with a chart or a list explains itself.
  const showsDescription = computed(
    () =>
      Boolean(mainWorkout.value?.description) &&
      !mainWorkout.value.completed &&
      !hasIntensityChart(mainWorkout.value)
  )

  const otherWorkouts = computed(() =>
    dayWorkouts.value.filter((w: any) => w !== mainWorkout.value)
  )
  const now = useNow({ interval: 60_000 })
  const isMorning = computed(() => !!now.value && getUserLocalTime() < '11:00')

  /** A planned workout that is still open late in the day may only be missing its upload. */
  const mayHaveTrained = computed(() => !isMorning.value && today.value.open.length > 0)

  /** The one thing to do before the coach can give advice. */
  const nextStep = computed(() => {
    // Not asking for a check-in that may be there already
    if (allDone.value || props.checkinLoading) return null
    // The advice, also one that failed, has its own button.
    if (today.value.adviceApplies && checkinStore.isCompleted) return null
    if (checkinStore.isPartlyAnswered) {
      return { title: t.value('training_recommendation_checkin_partial_title'), hint: '' }
    }
    if (checkinStore.isCompleted) {
      return {
        title: t.value('training_recommendation_ready_title'),
        hint: t.value('training_recommendation_ready_hint')
      }
    }
    if (!today.value.open.length) {
      return { title: t.value('training_recommendation_checkin_question_today'), hint: '' }
    }
    return {
      title: t.value(
        isMorning.value
          ? 'training_recommendation_checkin_question'
          : 'training_recommendation_checkin_question_later'
      ),
      hint: t.value('training_recommendation_checkin_hint')
    }
  })

  // Before the check-in the advice waits in the menu, so that the card asks for one thing.
  const showAdviceButton = computed(
    () => today.value.adviceApplies || (!allDone.value && checkinStore.isCompleted)
  )

  /** What the advice costs: a plan the athlete doesn't have, or one of the few left this week. */
  const adviceNote = computed(() => {
    if (isRecommendationLocked.value) {
      return { color: 'warning', variant: 'subtle', label: lockedTierLabel.value } as const
    }
    return recommendationRemainingLabel.value
      ? ({
          color: 'neutral',
          variant: 'subtle',
          label: recommendationRemainingLabel.value
        } as const)
      : null
  })

  const moreItems = computed(() => [
    [
      ...(!showAdviceButton.value
        ? [
            {
              label: getButtonLabel(),
              icon: 'i-ph-sparkle-bold',
              onSelect: () => void handleAnalyzeClick()
            }
          ]
        : []),
      ...(recommendationStore.todayRecommendation
        ? [
            {
              label: t.value('training_recommendation_details_button'),
              icon: 'i-ph-list-magnifying-glass-bold',
              onSelect: () => emit('open-details')
            }
          ]
        : []),
      ...(checkinStore.isCompleted || allDone.value
        ? [
            {
              label: t.value('training_recommendation_checkin_title'),
              icon: 'i-ph-clipboard-text-bold',
              onSelect: () => emit('open-checkin')
            }
          ]
        : []),
      {
        label: t.value('quick_add_title'),
        icon: 'i-ph-books-bold',
        onSelect: () => openAddWorkout()
      },
      {
        label: t.value('training_recommendation_adhoc_modal_generate_button'),
        icon: 'i-ph-plus-bold',
        onSelect: () => openCreateAdHoc()
      }
    ],
    [
      {
        label: t.value('recovery_context_log_event'),
        icon: 'i-ph-first-aid-kit-bold',
        onSelect: () => openCreateRecoveryEvent()
      },
      {
        label: t.value('recovery_context_view_history'),
        icon: 'i-ph-clock-counter-clockwise-bold',
        to: '/recovery'
      }
    ]
  ])

  const canAccept = computed(
    () =>
      today.value.canChangeSession &&
      Boolean(recommendation.value?.analysisJson?.suggested_modifications) &&
      !recommendation.value.userAccepted
  )

  function getChartPreference(workout: any): 'power' | 'hr' | 'pace' {
    const primaryMetric = String(
      workout?.lastGenerationSettingsSnapshot?.targetPolicy?.primaryMetric ||
        workout?.createdFromSettingsSnapshot?.targetPolicy?.primaryMetric ||
        ''
    ).toLowerCase()

    if (primaryMetric === 'heartrate') return 'hr'
    if (primaryMetric === 'pace') return 'pace'
    if (primaryMetric === 'power') return 'power'

    const flattenedSteps = flattenWorkoutSteps(workout?.structuredWorkout?.steps || [])
    const primaryTargets = flattenedSteps
      .map((step: any) => String(step?.primaryTarget || '').toLowerCase())
      .filter(Boolean)

    if (primaryTargets.length > 0) {
      const counts = primaryTargets.reduce((acc: Record<string, number>, metric: string) => {
        acc[metric] = (acc[metric] || 0) + 1
        return acc
      }, {})
      if ((counts.power || 0) >= Math.max(counts.heartrate || 0, counts.pace || 0)) return 'power'
      if ((counts.heartrate || 0) >= Math.max(counts.power || 0, counts.pace || 0)) return 'hr'
      if ((counts.pace || 0) > 0) return 'pace'
    }

    if (flattenedSteps.some((step: any) => step?.power)) return 'power'
    if (flattenedSteps.some((step: any) => step?.heartRate)) return 'hr'
    if (flattenedSteps.some((step: any) => step?.pace)) return 'pace'

    return 'power'
  }

  function getChartSportSettings(workout: any) {
    const allSportSettings = userStore.profile?.sportSettings || []
    const specific = getSportSettingsForActivity(allSportSettings, workout?.type || '')
    const fallback = getDefaultSportSettings(allSportSettings)

    return (
      specific || {
        ftp: userStore.currentFtp,
        lthr: fallback?.lthr,
        maxHr: fallback?.maxHr,
        thresholdPace: fallback?.thresholdPace,
        hrZones: fallback?.hrZones || [],
        powerZones: fallback?.powerZones || [],
        paceZones: fallback?.paceZones || [],
        targetPolicy: fallback?.targetPolicy,
        loadPreference: fallback?.loadPreference
      }
    )
  }

  function openCreateAdHoc() {
    showCreateAdHoc.value = true
  }

  function openRecoveryItem(item: RecoveryContextItem) {
    selectedRecoveryItem.value = item
    isRecoveryCreateMode.value = false
    isRecoveryContextOpen.value = true
  }

  function openCreateRecoveryEvent() {
    selectedRecoveryItem.value = null
    isRecoveryCreateMode.value = true
    isRecoveryContextOpen.value = true
  }

  function contextSourceLabel(sourceType: RecoveryContextSourceType) {
    if (sourceType === 'imported') return t.value('recovery_context_source_imported')
    if (sourceType === 'manual_event') return t.value('recovery_context_source_manual')
    return t.value('recovery_context_source_checkin')
  }

  function contextChipClass(sourceType: RecoveryContextSourceType) {
    if (sourceType === 'imported') {
      return 'border-default text-default hover:border-default hover:text-default'
    }
    if (sourceType === 'manual_event') {
      return 'border-warning/25 text-warning hover:border-warning/25'
    }
    return 'border-success/25 text-success hover:border-success/25'
  }

  /** The advice that was on the page when the athlete started to write. */
  let refinedAdviceId: string | undefined

  function openRefineModal() {
    refinedAdviceId = recommendation.value?.id
    showRefine.value = true
  }

  async function handleAccept() {
    // Advice that turns out to be out of date is gone after the request.
    const accepted = recommendationStore.todayRecommendation
    if (!accepted?.id) return

    accepting.value = true
    await recommendationStore.acceptRecommendation(accepted.id)
    accepting.value = false

    trackRecommendationAccept(accepted.id, accepted.recommendation)
  }

  const waitingForProfile = ref(false)

  async function checkProfileAndGenerate(feedback?: string, adviceId?: string) {
    if (waitingForProfile.value) return false

    // Check if profile needs update before generating recommendation
    const profileStatus = checkProfileStale(
      userStore.profile?.profileLastUpdated,
      userStore.profile?.latestWorkoutDate
    )

    if (profileStatus.isStale) {
      showDashboardProgressToast(
        toast,
        {
          title: t.value('training_recommendation_updating_profile_first'),
          description: t.value('training_recommendation_updating_profile_outdated'),
          color: 'info',
          icon: 'i-ph-user-circle-bold'
        },
        'dashboard.profile.precheck.stale'
      )

      waitingForProfile.value = true
      try {
        const reportId = await userStore.generateProfile()
        // The endpoint only queues the profile, and the recommendation reads the finished one
        if (reportId) {
          await waitForReport(reportId, (id) => ($fetch as any)(`/api/reports/${id}`))
        }
      } catch (e) {
        console.error('Profile generation failed, proceeding with recommendation anyway', e)
      } finally {
        waitingForProfile.value = false
      }
    }

    trackRecommendationRequest(!!feedback, !!feedback)

    return recommendationStore.generateTodayRecommendation(feedback, undefined, adviceId)
  }

  const refineUnsent = ref(false)

  async function handleRefine(feedback: string) {
    // An outdated profile is brought up to date first, which can take a minute or more. The dialog
    // does not wait for it, and shows the text again when it is opened after a failure.
    refineUnsent.value = true
    showRefine.value = false
    if (!(await checkProfileAndGenerate(feedback, refinedAdviceId))) return
    refineUnsent.value = false
    // Opened again meanwhile, it still shows the text that was sent
    showRefine.value = false
  }

  async function handleCreateAdHoc(data: any) {
    showCreateAdHoc.value = false
    await recommendationStore.generateAdHocWorkout(data)
  }

  async function handleAnalyzeClick() {
    // Advice that no longer applies is replaced, not refined
    if (today.value.adviceApplies) {
      await handleLockedAction({
        operation: 'activity_recommendation',
        featureTitle: t.value('training_recommendation_feature_title'),
        onAllowed: () => openRefineModal()
      })
      return
    }

    await handleLockedAction({
      operation: 'activity_recommendation',
      featureTitle: t.value('training_recommendation_feature_title'),
      onAllowed: async () => {
        isSyncingForAnalysis.value = true
        try {
          await integrationStore.syncAllData()
        } finally {
          isSyncingForAnalysis.value = false
        }

        await checkProfileAndGenerate()
      }
    })
  }

  function getButtonLabel() {
    if (isSyncingForAnalysis.value) return t.value('training_recommendation_syncing')
    if (userStore.generating) return t.value('training_recommendation_updating_profile')
    if (recommendationStore.generating) return t.value('training_recommendation_thinking')
    if (today.value.adviceApplies) return t.value('training_recommendation_refine_button')
    return t.value('training_recommendation_get_advice')
  }

  function getLoadingText() {
    if (recommendationStore.generatingAdHoc)
      return t.value('training_recommendation_loading_designing')
    if (userStore.generating || waitingForProfile.value)
      return t.value('training_recommendation_loading_profile')
    if (recommendationStore.generating)
      return t.value('training_recommendation_loading_recommendation')
    return t.value('training_recommendation_loading_generic')
  }

  function getRecommendationLabel(rec: string) {
    const labels: Record<string, string> = {
      proceed: t.value('training_recommendation_label_proceed'),
      modify: t.value('training_recommendation_label_modify'),
      reduce_intensity: t.value('training_recommendation_label_reduce'),
      rest: t.value('training_recommendation_label_rest')
    }
    return labels[rec] || rec
  }
</script>
