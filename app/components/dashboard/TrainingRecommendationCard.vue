<template>
  <UCard
    v-if="isOnboarded"
    :ui="{ root: 'rounded-none sm:rounded-xl' }"
    class="flex flex-col overflow-hidden"
  >
    <template #header>
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-2">
          <h3 class="text-base font-semibold text-highlighted">
            {{ t('training_recommendation_header') }}
          </h3>
        </div>
        <div class="flex items-center gap-2">
          <UButton
            v-if="recommendationStore.todayWorkouts.length > 0"
            size="xs"
            color="neutral"
            variant="ghost"
            icon="i-heroicons-plus"
            :label="t('training_recommendation_new_adhoc')"
            class="-my-1"
            @click.stop="openCreateAdHoc"
          />
          <UBadge
            v-if="recommendationStore.todayRecommendation?.status === 'COMPLETED'"
            :color="getRecommendationColor(recommendationStore.todayRecommendation.recommendation)"
            variant="subtle"
            size="sm"
            class="font-semibold"
          >
            {{ getRecommendationLabel(recommendationStore.todayRecommendation.recommendation) }}
          </UBadge>
        </div>
      </div>
    </template>

    <div
      v-if="
        recommendationStore.loading ||
        recommendationStore.generating ||
        recommendationStore.generatingAdHoc
      "
      class="text-sm text-muted py-4 text-center flex-grow"
    >
      <UIcon name="i-heroicons-arrow-path" class="w-5 h-5 animate-spin inline" />
      <p class="mt-2">{{ getLoadingText() }}</p>
      <p
        v-if="recommendationStore.generating || recommendationStore.generatingAdHoc"
        class="text-xs mt-1"
      >
        {{ t('training_recommendation_loading_time_warning') }}
      </p>
    </div>

    <div v-else class="flex-grow space-y-4">
      <!-- The Plan Section -->
      <div>
        <ul v-if="recommendationStore.todayWorkouts.length > 0" class="divide-y divide-default">
          <li
            v-for="workout in recommendationStore.todayWorkouts"
            :key="workout.id"
            class="py-4 first:pt-0 last:pb-0"
          >
            <NuxtLink
              :to="`/workouts/planned/${workout.id}`"
              class="group flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
              :class="workout.type === 'Rest' && 'opacity-60'"
            >
              <span class="flex min-w-0 items-start gap-3">
                <UIcon
                  :name="getWorkoutIcon(workout.type)"
                  class="mt-0.5 size-6 shrink-0 text-muted"
                />
                <span class="min-w-0">
                  <span class="flex items-center gap-2">
                    <span
                      class="break-words text-lg font-semibold text-highlighted transition-colors group-hover:text-primary"
                      >{{ workout.title }}</span
                    >
                    <UBadge
                      v-if="workout.completed"
                      color="success"
                      variant="subtle"
                      size="sm"
                      class="shrink-0"
                    >
                      {{ t('training_recommendation_done') }}
                    </UBadge>
                  </span>
                  <span class="mt-0.5 block text-sm text-muted">{{ workoutMeta(workout) }}</span>
                </span>
              </span>
              <MiniWorkoutChart
                v-if="workout.structuredWorkout && workout.type !== 'Rest'"
                class="h-14 w-full shrink-0 sm:w-56 lg:w-72"
                :workout="workout"
                :sport-settings="getChartSportSettings(workout)"
                :preference="getChartPreference(workout)"
              />
            </NuxtLink>
          </li>
        </ul>

        <div v-else class="flex items-center justify-between">
          <div class="flex items-center gap-2 text-muted">
            <UIcon name="i-heroicons-calendar" class="w-5 h-5" />
            <span class="text-sm">{{ t('training_recommendation_no_workout') }}</span>
          </div>
          <UButton
            size="xs"
            color="primary"
            variant="soft"
            icon="i-heroicons-sparkles"
            @click="
              () => {
                void openCreateAdHoc()
              }
            "
          >
            {{ t('training_recommendation_generate') }}
          </UButton>
        </div>
      </div>

      <div class="border-t border-default pt-4">
        <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <h4 class="text-sm font-semibold text-highlighted">
            {{ t('training_recommendation_recovery_title') }}
          </h4>
          <div class="-mr-2 flex items-center">
            <UButton
              color="neutral"
              variant="ghost"
              size="xs"
              icon="i-lucide-plus"
              @click="
                () => {
                  void openCreateRecoveryEvent()
                }
              "
            >
              {{ t('recovery_context_log_event') }}
            </UButton>
            <UButton to="/recovery" color="neutral" variant="ghost" size="xs">
              {{ t('recovery_context_view_history') }}
            </UButton>
          </div>
        </div>
        <div v-if="activeRecoveryItems.length" class="mt-3 flex flex-wrap gap-2">
          <button
            v-for="item in activeRecoveryItems"
            :key="item.id"
            type="button"
            class="inline-flex items-center gap-2 rounded-full border bg-default px-3 py-1.5 text-xs font-medium transition-colors hover:bg-muted"
            :class="contextChipClass(item.sourceType)"
            @click="
              () => {
                void openRecoveryItem(item)
              }
            "
          >
            <div
              class="flex size-6 items-center justify-center rounded-full"
              :style="{ backgroundColor: item.color }"
            >
              <UIcon :name="item.icon" class="size-3.5 text-highlighted" />
            </div>
            <span>{{ item.label }}</span>
            <span class="text-2xs font-medium text-muted">{{
              contextSourceLabel(item.sourceType)
            }}</span>
          </button>
        </div>
        <p v-else class="mt-1 max-w-2xl text-sm text-muted">
          {{ t('training_recommendation_recovery_empty') }}
        </p>
      </div>

      <!-- The Insight Section -->
      <div
        v-if="recommendationStore.todayRecommendation"
        class="space-y-4 border-t border-default pt-4"
      >
        <p class="max-w-3xl break-words text-sm leading-relaxed text-default">
          {{ recommendationStore.todayRecommendation.reasoning }}
        </p>

        <div v-if="checkinStore.currentCheckin?.questions?.length">
          <div class="flex items-center justify-between gap-2">
            <p class="text-sm font-semibold text-highlighted">
              {{ t('training_recommendation_submission') }}
            </p>
            <UButton
              color="neutral"
              variant="ghost"
              size="xs"
              @click="
                () => {
                  void $emit('open-checkin')
                }
              "
            >
              {{ t('training_recommendation_checkin_edit') }}
            </UButton>
          </div>
          <p class="mt-1 text-xs text-muted">
            {{ todayCheckinSummary }}
          </p>
        </div>

        <div
          v-if="recommendationStore.todayRecommendation.analysisJson?.suggested_modifications"
          class="border-l-2 border-primary pl-4"
        >
          <div class="flex justify-between items-start mb-2 gap-2">
            <p class="text-sm font-semibold text-highlighted">
              {{ t('training_recommendation_suggested_modification') }}
            </p>
            <div
              v-if="recommendationStore.todayRecommendation.userAccepted"
              class="shrink-0 flex items-center gap-1 text-green-600 dark:text-green-400 text-xs font-semibold bg-green-100 dark:bg-green-900/30 px-2 py-0.5 rounded"
            >
              <UIcon name="i-heroicons-check" class="w-3 h-3" />
              <span>{{ t('training_recommendation_accepted') }}</span>
            </div>
          </div>
          <p class="text-sm text-default break-words leading-snug">
            {{
              recommendationStore.todayRecommendation.analysisJson.suggested_modifications
                .description
            }}
          </p>
          <p class="mt-2 text-2xs text-muted">
            {{ t('training_recommendation_proposal_only') }}
          </p>
        </div>

        <div class="flex justify-end pt-2">
          <AiFeedback
            v-if="recommendationStore.todayRecommendation.llmUsageId"
            :llm-usage-id="recommendationStore.todayRecommendation.llmUsageId"
            :initial-feedback="recommendationStore.todayRecommendation.feedback"
            :initial-feedback-text="recommendationStore.todayRecommendation.feedbackText"
          />
        </div>
      </div>
    </div>

    <template #footer>
      <div class="flex flex-wrap items-center gap-2 border-t border-default pt-4">
        <UButton
          v-if="!checkinStore.isCompleted"
          icon="i-heroicons-clipboard-document-check"
          size="sm"
          @click.stop="$emit('open-checkin')"
        >
          {{ t('training_recommendation_daily_checkin_button') }}
        </UButton>
        <UButton
          v-else
          icon="i-heroicons-clipboard-document-check"
          size="sm"
          color="neutral"
          variant="outline"
          @click.stop="$emit('open-checkin')"
        >
          {{ t('training_recommendation_checkin_title') }}
        </UButton>
        <div
          v-if="recommendationStore.todayRecommendation && !recommendationStore.generating"
          class="flex gap-2"
        >
          <UButton
            color="neutral"
            variant="outline"
            size="sm"
            class="whitespace-nowrap"
            @click="
              () => {
                void $emit('open-details')
              }
            "
          >
            {{ t('training_recommendation_details_button') }}
          </UButton>
          <UButton
            v-if="canAccept"
            color="success"
            variant="solid"
            size="sm"
            class="whitespace-nowrap"
            :loading="accepting"
            @click="
              () => {
                void handleAccept()
              }
            "
          >
            {{ t('training_recommendation_accept_button') }}
          </UButton>
        </div>
        <div class="contents">
          <div class="flex items-center gap-2">
            <UButton
              class="whitespace-nowrap"
              :color="checkinStore.isCompleted && !canAccept ? 'primary' : 'neutral'"
              :variant="checkinStore.isCompleted && !canAccept ? 'solid' : 'outline'"
              size="sm"
              :loading="recommendationStore.generating || isSyncingForAnalysis"
              :disabled="
                recommendationStore.generating ||
                recommendationStore.generatingAdHoc ||
                isSyncingForAnalysis
              "
              :icon="
                isRecommendationLocked
                  ? 'i-heroicons-lock-closed'
                  : !recommendationStore.todayRecommendation
                    ? 'i-heroicons-sparkles'
                    : 'i-heroicons-adjustments-horizontal'
              "
              @click="
                () => {
                  void handleAnalyzeClick()
                }
              "
            >
              {{ getButtonLabel() }}
            </UButton>
            <UBadge
              v-if="isRecommendationLocked"
              color="warning"
              variant="subtle"
              size="xs"
              class="shrink-0 font-semibold"
            >
              {{ lockedTierLabel }}
            </UBadge>
            <UBadge
              v-else-if="recommendationRemainingLabel"
              color="neutral"
              variant="subtle"
              size="xs"
              class="shrink-0 font-semibold"
            >
              {{ recommendationRemainingLabel }}
            </UBadge>
          </div>
          <p v-if="!recommendationStore.todayRecommendation" class="w-full text-xs text-muted">
            {{ t('training_recommendation_coach_analysis_description') }}
          </p>
        </div>
      </div>
    </template>
  </UCard>

  <DashboardCreateAdHocModal
    v-model:open="showCreateAdHoc"
    :loading="recommendationStore.generatingAdHoc"
    @submit="handleCreateAdHoc"
  />

  <DashboardRefineRecommendationModal
    v-model:open="showRefine"
    :loading="recommendationStore.generating"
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
  import { useTranslate } from '@tolgee/vue'
  import DashboardCreateAdHocModal from '~/components/dashboard/DashboardCreateAdHocModal.vue'
  import DashboardRefineRecommendationModal from '~/components/dashboard/DashboardRefineRecommendationModal.vue'
  import RecoveryContextSlideover from '~/components/recovery/RecoveryContextSlideover.vue'
  import MiniWorkoutChart from '~/components/workouts/MiniWorkoutChart.vue'
  import { showDashboardProgressToast } from '~/utils/dashboard-progress-toast'
  import { getDefaultSportSettings, getSportSettingsForActivity } from '~/utils/sportSettings'
  import {
    getWorkoutIcon,
    getWorkoutColorClass,
    getWorkoutBorderColorClass
  } from '~/utils/activity-types'
  import type { RecoveryContextItem, RecoveryContextSourceType } from '~/types/recovery-context'

  const { t } = useTranslate('dashboard')

  function workoutMeta(workout: any): string {
    if (workout.type === 'Rest') return t.value('training_recommendation_rest_day')
    return [
      workout.durationSec && `${Math.round(workout.durationSec / 60)}m`,
      workout.tss && `${Math.round(workout.tss)} TSS`,
      formatActivityType(workout.type)
    ]
      .filter(Boolean)
      .join(' · ')
  }
  const integrationStore = useIntegrationStore()
  const recommendationStore = useRecommendationStore()
  const userStore = useUserStore()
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

    // 3. Check if user has ANY data (Workouts, Nutrition, or Wellness)
    if (
      userStore.dataSyncStatus?.workouts ||
      userStore.dataSyncStatus?.nutrition ||
      userStore.dataSyncStatus?.wellness
    )
      return true

    return false
  })

  defineEmits(['open-details', 'open-checkin'])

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

  onMounted(async () => {
    await recommendationStore.fetchTodayWorkout()
  })

  const todayCheckinSummary = computed(() => {
    const questions = checkinStore.currentCheckin?.questions || []
    const answered = questions.filter((question: any) => question.answer)
    const summary = answered
      .slice(0, 2)
      .map((question: any) => `${question.text}: ${question.answer}`)
      .join(' • ')

    if (summary && checkinStore.currentCheckin?.userNotes) {
      return `${summary} • ${checkinStore.currentCheckin.userNotes}`
    }

    return (
      summary ||
      checkinStore.currentCheckin?.userNotes ||
      t.value('training_recommendation_checkin_submitted')
    )
  })

  const canAccept = computed(() => {
    return (
      recommendationStore.todayRecommendation?.analysisJson?.suggested_modifications &&
      !recommendationStore.todayRecommendation?.userAccepted
    )
  })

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
    const allSportSettings = userStore.profile?.profile?.sportSettings || []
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

  function flattenWorkoutSteps(steps: any[]): any[] {
    if (!Array.isArray(steps)) return []

    const flattened: any[] = []
    for (const step of steps) {
      const children = Array.isArray(step?.steps) ? step.steps : []
      if (children.length > 0) {
        const repsRaw = Number(step?.reps ?? step?.repeat ?? step?.intervals)
        const reps = repsRaw > 1 ? repsRaw : 1
        for (let i = 0; i < reps; i++) {
          flattened.push(...flattenWorkoutSteps(children))
        }
      } else {
        flattened.push(step)
      }
    }

    return flattened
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
      return 'border-sky-200 text-sky-900 hover:border-sky-300 hover:text-sky-700 dark:border-sky-950/60 dark:text-sky-100'
    }
    if (sourceType === 'manual_event') {
      return 'border-amber-200 text-amber-900 hover:border-amber-300 hover:text-amber-700 dark:border-amber-950/60 dark:text-amber-100'
    }
    return 'border-teal-200 text-teal-900 hover:border-teal-300 hover:text-teal-700 dark:border-teal-950/60 dark:text-teal-100'
  }

  function openRefineModal() {
    showRefine.value = true
  }

  async function handleAccept() {
    if (!recommendationStore.todayRecommendation?.id) return

    accepting.value = true
    await recommendationStore.acceptRecommendation(recommendationStore.todayRecommendation.id)
    accepting.value = false

    trackRecommendationAccept(
      recommendationStore.todayRecommendation.id,
      recommendationStore.todayRecommendation.recommendation
    )
  }

  async function checkProfileAndGenerate(feedback?: string) {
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
          icon: 'i-heroicons-user-circle'
        },
        'dashboard.profile.precheck.stale'
      )

      try {
        await userStore.generateProfile()
      } catch (e) {
        console.error('Profile generation failed, proceeding with recommendation anyway', e)
      }
    }

    trackRecommendationRequest(!!feedback, !!feedback)

    await recommendationStore.generateTodayRecommendation(feedback)
  }

  async function handleRefine(feedback: string) {
    showRefine.value = false
    await checkProfileAndGenerate(feedback)
  }

  async function handleCreateAdHoc(data: any) {
    showCreateAdHoc.value = false
    await recommendationStore.generateAdHocWorkout(data)
  }

  async function handleAnalyzeClick() {
    if (recommendationStore.todayRecommendation) {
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
    if (recommendationStore.todayRecommendation)
      return t.value('training_recommendation_refine_button')
    return t.value('training_recommendation_analyze_readiness_button')
  }

  function getLoadingText() {
    if (recommendationStore.generatingAdHoc)
      return t.value('training_recommendation_loading_designing')
    if (userStore.generating) return t.value('training_recommendation_loading_profile')
    if (recommendationStore.generating)
      return t.value('training_recommendation_loading_recommendation')
    return t.value('training_recommendation_loading_generic')
  }

  function getRecommendationColor(rec: string): 'success' | 'warning' | 'error' | 'neutral' {
    const colors: Record<string, 'success' | 'warning' | 'error' | 'neutral'> = {
      proceed: 'success',
      modify: 'warning',
      reduce_intensity: 'warning',
      rest: 'error'
    }
    return colors[rec] || 'neutral'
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
