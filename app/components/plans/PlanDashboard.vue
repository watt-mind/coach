<template>
  <div class="space-y-3 sm:space-y-6">
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0">
        <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
          {{ t('page_title') }}
        </h1>
        <p class="text-sm text-muted">
          {{ plan.goal?.title || plan.name || t('dashboard_untitled') }}
          <template v-if="plan.targetDate">
            · {{ t('dashboard_target', { date: formatTargetDate(plan.targetDate) }) }}
          </template>
        </p>
      </div>
      <UDropdownMenu :items="planMenu" :content="{ align: 'end' }">
        <UButton
          color="neutral"
          variant="ghost"
          icon="i-ph-dots-three-bold"
          :aria-label="t('dashboard_plan_actions')"
        />
      </UDropdownMenu>
    </div>

    <!-- Abandon Plan Modal -->
    <UModal
      v-model:open="showAbandonModal"
      :title="t('dashboard_abandon_title')"
      :description="t('dashboard_abandon_description')"
    >
      <template #body>
        <div class="space-y-4">
          <div class="bg-error/5 p-4 rounded-lg text-sm text-error flex gap-3">
            <UIcon name="i-ph-warning-bold" class="w-5 h-5 flex-shrink-0" />
            <div>
              <p class="font-semibold">{{ t('dashboard_cannot_undo') }}</p>
              <p class="mt-1">
                {{ t('dashboard_abandon_warning') }}
              </p>
            </div>
          </div>

          <div class="flex justify-end gap-2 mt-4">
            <UButton
              color="neutral"
              variant="outline"
              @click="
                () => {
                  showAbandonModal = false
                }
              "
              >{{ t('dashboard_keep_plan') }}</UButton
            >
            <UButton
              color="error"
              :loading="abandoning"
              @click="
                () => {
                  void confirmAbandon()
                }
              "
              >{{ t('dashboard_abandon_plan') }}</UButton
            >
          </div>
        </div>
      </template>
    </UModal>

    <!-- Week Off Modal -->
    <UModal
      v-model:open="showWeekOffModal"
      :title="t('dashboard_week_off_title')"
      :description="t('dashboard_week_off_description')"
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                showWeekOffModal = false
              }
            "
            >{{ t('dashboard_cancel') }}</UButton
          >
          <UButton
            color="error"
            :loading="savingWeekOff"
            @click="
              () => {
                void confirmWeekOff()
              }
            "
            >{{ t('dashboard_week_off_confirm') }}</UButton
          >
        </div>
      </template>
    </UModal>

    <!-- Save Template Modal -->
    <UModal
      v-model:open="showSaveTemplateModal"
      :title="t('dashboard_save_template_title')"
      :description="t('dashboard_save_template_description')"
    >
      <template #body>
        <div class="space-y-4">
          <p class="text-sm text-muted">{{ t('dashboard_save_template_hint') }}</p>
          <UFormField :label="t('dashboard_template_name')" required>
            <UInput
              v-model="templateName"
              :placeholder="t('dashboard_template_name_placeholder')"
              class="w-full"
            />
          </UFormField>
          <UFormField :label="t('dashboard_description_label')">
            <UTextarea
              v-model="templateDescription"
              :placeholder="t('dashboard_notes_placeholder')"
              class="w-full"
            />
          </UFormField>

          <div class="flex justify-end gap-2 mt-4">
            <UButton
              color="neutral"
              variant="outline"
              @click="
                () => {
                  showSaveTemplateModal = false
                }
              "
              >{{ t('dashboard_cancel') }}</UButton
            >
            <UButton
              color="primary"
              :loading="savingTemplate"
              @click="
                () => {
                  void saveTemplate()
                }
              "
              >{{ t('dashboard_save') }}</UButton
            >
          </div>
        </div>
      </template>
    </UModal>

    <!-- Plan Structure Editor Modal -->
    <UModal
      v-model:open="showTimelineEditor"
      :title="t('dashboard_edit_plan_structure')"
      :ui="{ content: 'sm:max-w-2xl' }"
      :description="t('dashboard_edit_structure_description')"
    >
      <template #body>
        <div>
          <PlanTimelineEditor
            :plan-id="plan.id"
            :blocks="plan.blocks"
            :start-date="plan.startDate"
            @save="onStructureSaved"
            @cancel="showTimelineEditor = false"
          />
        </div>
      </template>
    </UModal>

    <UModal
      v-model:open="showAdaptModal"
      :title="t('dashboard_adapt_title')"
      :description="t('dashboard_adapt_description')"
      :ui="{ content: 'max-w-3xl' }"
    >
      <template #body>
        <div class="space-y-4">
          <p class="text-sm text-muted">
            {{ t('dashboard_adapt_intro') }}
          </p>

          <div class="grid grid-cols-1 gap-3">
            <UButton
              block
              variant="outline"
              color="neutral"
              icon="i-ph-fast-forward-bold"
              :loading="adapting === 'RECALCULATE_WEEK'"
              @click="
                () => {
                  void adaptPlan('RECALCULATE_WEEK')
                }
              "
            >
              {{ t('dashboard_recalculate_week') }}
            </UButton>
            <p class="text-2xs text-muted text-center px-4">
              {{ t('dashboard_recalculate_hint') }}
            </p>
          </div>

          <PlanSettingsForm
            :plan="plan"
            :can-regenerate="!!blockToRegenerate && !generatingWorkouts && !isGenerating"
            class="border-t border-default pt-5"
            @saved="handleSettingsSaved"
          />
        </div>
      </template>
    </UModal>

    <!-- Plan with AI Modal -->
    <PlanAIModal
      v-model="showAIPlanModal"
      :loading="generatingWorkouts"
      :week-label="
        selectedWeek
          ? t('dashboard_week_label', {
              number: selectedWeek.weekNumber,
              start: formatShortDay(selectedWeek.startDate),
              end: formatShortDay(selectedWeek.endDate)
            })
          : undefined
      "
      :start-date="selectedWeek?.startDate"
      :end-date="selectedWeek?.endDate"
      @generate="generatePlanWithAI"
    />

    <!-- Plan Overview Modal -->
    <PlanOverviewModal v-model:open="showOverview" :plan="plan" />

    <!-- The week: what it is about and what to do -->
    <section v-if="selectedBlock" class="rounded-xl border border-default bg-default">
      <div class="space-y-2 px-4 pt-4 sm:px-5">
        <template v-if="selectedWeek">
          <div class="flex items-start justify-between gap-2">
            <h2 class="text-2xl font-semibold text-highlighted">{{ weekHeadline }}</h2>
            <UDropdownMenu :items="weekMenu" :content="{ align: 'end' }">
              <UButton
                color="neutral"
                variant="ghost"
                icon="i-ph-dots-three-bold"
                :loading="generatingWorkouts || generatingAllStructures || fetchingIndependent"
                :aria-label="t('dashboard_week_actions')"
              />
            </UDropdownMenu>
          </div>
          <p class="max-w-prose text-base">
            {{ selectedFocus }}
          </p>
          <p class="text-sm tabular-nums text-muted">{{ weekLoad }}</p>
          <div
            v-if="weekExcess"
            class="flex flex-wrap items-center gap-x-4 gap-y-2 border-l-2 border-warning py-1 pl-3"
          >
            <div class="min-w-0">
              <p class="flex items-center gap-2 text-base font-semibold text-highlighted">
                <UIcon name="i-ph-warning-bold" class="size-5 shrink-0 text-warning" />
                {{ weekExcess.title }}
              </p>
              <p class="text-sm tabular-nums text-muted">{{ weekExcess.detail }}</p>
            </div>
            <UButton
              :to="{ path: '/chat', query: { initialMessage: weekExcess.message } }"
              color="neutral"
              variant="outline"
              icon="i-ph-chat-circle-dots-bold"
            >
              {{ t('dashboard_review_week') }}
            </UButton>
          </div>
        </template>
        <h2 v-else class="text-2xl font-semibold text-highlighted">{{ selectedBlock.name }}</h2>
        <UTabs
          v-if="selectedBlock.weeks?.length > 1"
          :model-value="selectedWeekId ?? undefined"
          :items="weekItems"
          :content="false"
          size="xs"
          class="w-full sm:w-96"
          @update:model-value="selectedWeekId = String($event)"
        />
      </div>

      <!-- A phase without weeks -->
      <div
        v-if="!selectedBlock.weeks || selectedBlock.weeks.length === 0"
        class="space-y-3 px-4 py-8 text-center"
      >
        <h3 class="text-base font-semibold text-highlighted">{{ t('dashboard_empty_phase') }}</h3>
        <p class="mx-auto max-w-xs text-sm text-muted">
          {{ t('dashboard_empty_phase_description') }}
        </p>
        <UButton
          icon="i-ph-sparkle-bold"
          :loading="generatingWorkouts"
          @click="generateWorkoutsForBlock"
        >
          {{ t('dashboard_initialize_phase') }}
        </UButton>
      </div>

      <template v-else-if="selectedWeek">
        <ul
          v-if="visibleWorkouts.length"
          class="mt-3 divide-y divide-default border-t border-default"
        >
          <PlanWorkoutRow
            v-for="(workout, index) in visibleWorkouts"
            :key="workout.id"
            :workout="workout"
            :today="isToday(workout.date)"
            :local="isLocalWorkout(workout)"
            :busy="publishingId === workout.id || generatingStructureForWorkoutId === workout.id"
            :first="!findStepTarget(Number(index), -1)"
            :last="!findStepTarget(Number(index), 1)"
            :class="draggingId === workout.id && 'opacity-50'"
            draggable="true"
            @dragstart="onDragStart($event, workout)"
            @dragover.prevent
            @drop="onDrop($event, workout)"
            @link="linkWorkout(workout)"
            @unlink="unlinkWorkout(workout)"
            @generate="generateStructureForWorkout(workout.id)"
            @publish="publishWorkout(workout)"
            @move="moveByStep(Number(index), $event)"
          />
        </ul>

        <div
          v-if="!selectedWeek.workouts?.length"
          aria-live="polite"
          class="border-t border-default px-4 py-8 text-center text-muted"
        >
          <p v-if="isRestWeek(selectedWeek)">{{ t('dashboard_week_off') }}</p>
          <div v-else-if="isGenerating" class="flex flex-col items-center gap-2">
            <UIcon name="i-ph-circle-notch-bold" class="size-8 animate-spin" />
            <span class="font-medium text-default">{{ t('dashboard_generating_workouts') }}</span>
            <span class="text-sm">{{ t('dashboard_generating_hint') }}</span>
          </div>
          <template v-else>
            <p>{{ t('dashboard_no_workouts') }}</p>
            <!-- A phase without any sessions has none to lose, so it is generated as a whole. -->
            <UButton
              v-if="isUngeneratedBlock"
              class="mt-3"
              :loading="generatingWorkouts"
              @click="generateWorkoutsForBlock"
            >
              {{ t('dashboard_initialize_phase') }}
            </UButton>
            <UButton
              v-else
              class="mt-3"
              :loading="generatingWorkouts"
              @click="
                () => {
                  void generatePlanWithAI()
                }
              "
            >
              {{ t('dashboard_generate_workouts') }}
            </UButton>
          </template>
        </div>

        <div v-if="selectedWeek.explanation" class="border-t border-default px-4 py-4 sm:px-5">
          <h3 class="mb-1 text-base font-semibold text-highlighted">
            {{ t('dashboard_coach_note') }}
          </h3>
          <p class="max-w-prose text-base">{{ selectedWeek.explanation }}</p>
        </div>
      </template>
    </section>

    <PlanSeasonStrip
      :plan="plan"
      :selected-id="selectedBlockId"
      @select="selectedBlockId = $event"
    />

    <div v-if="selectedWeek" class="rounded-xl border border-default bg-default">
      <WeeklyZoneSummary
        class="border-t-0"
        :user-ftp="userFtp"
        :can-generate="visibleWorkouts.some(canGenerateStructure)"
        :workouts="visibleWorkouts.filter((w: any) => w.completionStatus !== 'SKIPPED')"
        :loading="generatingAllStructures"
        @generate="generateAllStructureForWeek"
      />
    </div>

    <PlanWeekTargetsModal
      v-if="selectedWeek"
      v-model:open="showWeekTargets"
      :week="selectedWeek"
      :focus-options="focusOptions"
      @focus="updateWeekFocus"
      @volume="updateWeekVolume"
      @tss="updateWeekTss"
      @recovery="toggleWeekRecovery"
    />
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import PlanSeasonStrip from '~/components/plans/dashboard/PlanSeasonStrip.vue'
  import PlanWeekTargetsModal from '~/components/plans/dashboard/PlanWeekTargetsModal.vue'
  import PlanWorkoutRow from '~/components/plans/dashboard/PlanWorkoutRow.vue'
  import WeeklyZoneSummary from '~/components/ui/WeeklyZoneSummary.vue'
  import PlanAIModal from '~/components/plans/PlanAIModal.vue'
  import PlanOverviewModal from '~/components/plans/PlanOverviewModal.vue'
  import PlanSettingsForm from '~/components/plans/PlanSettingsForm.vue'
  import PlanTimelineEditor from '~/components/plans/PlanTimelineEditor.vue'
  import { TRAINING_BLOCK_FOCUSES } from '~/utils/training-constants'
  import { weekFocus } from '~/utils/week-focus'
  import { GENERATION_FAILURE_STATUSES } from '~/utils/generation-outcome'
  import { isRestWeek } from '~~/shared/rest-week'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('plans')

  const { getUserLocalDate, timezone } = useFormat()
  // Follows midnight, for what the page shows about today
  const { localDay } = useAthleteDay()

  const props = defineProps<{
    plan: any
    userFtp?: number
    isGenerating?: boolean
    shouldAutoGenerate?: boolean
    /** Actions of the page around the plan, shown in the plan's menu. */
    pageActions?: { label: string; icon: string; onSelect: () => void }[]
  }>()

  const emit = defineEmits(['refresh', 'generation-started'])

  const selectedBlockId = ref<string | null>(null)
  const selectedWeekId = ref<string | null>(null)
  const weekItems = computed(() =>
    (selectedBlock.value?.weeks ?? []).map((week: any) => ({
      label: t.value('dashboard_week_number', { number: week.weekNumber }),
      value: week.id
    }))
  )
  const { trackPlanBlockSelect, trackPlanWeekSelect } = useAnalytics()
  const showAdaptModal = ref(false)
  const showSaveTemplateModal = ref(false)
  const showTimelineEditor = ref(false)
  const showAbandonModal = ref(false)
  const showWeekOffModal = ref(false)
  const savingWeekOff = ref(false)
  const showAIPlanModal = ref(false)
  const showOverview = ref(false)
  const templateName = ref('')
  const templateDescription = ref('')
  const savingTemplate = ref(false)
  const abandoning = ref(false)
  const generatingWorkouts = ref(false)
  const generatingBlockId = ref<string | null>(null)
  const generatingStructureForWorkoutId = ref<string | null>(null)
  const generatingAllStructures = ref(false)
  const pendingBatchStructureWorkoutIds = ref<Set<string>>(new Set())
  const adapting = ref<string | null>(null)
  const draggingId = ref<string | null>(null)
  const showWeekTargets = ref(false)
  const publishingId = ref<string | null>(null)
  const toast = useToast()
  const upgradeModal = useUpgradeModal()

  // Independent Workouts Logic
  const showIndependentWorkouts = ref(false)
  const independentWorkouts = ref<any[]>([])
  const fetchingIndependent = ref(false)

  function onStructureSaved() {
    showTimelineEditor.value = false

    emit('refresh')
  }

  function handleQuotaError(
    error: any,
    featureTitle: string,
    featureDescription: string,
    operation: 'weekly_plan_generation' | 'generate_structured_workout' = 'weekly_plan_generation'
  ) {
    if (error.statusCode === 429 || error.message?.toLowerCase().includes('quota exceeded')) {
      void (async () => {
        const { showQuotaPaywall } = useQuotaPaywall()
        await showQuotaPaywall({
          operation,
          title: t.value('dashboard_quota_title'),
          featureTitle,
          reason: 'quota_exceeded'
        })
      })()
      return true
    }

    if (error.statusCode === 403 || error.message?.toLowerCase().includes('upgrade to pro')) {
      upgradeModal.show({
        title: t.value('dashboard_pro_feature'),
        featureTitle,
        featureDescription,
        recommendedTier: 'pro',
        bullets: [
          t.value('dashboard_bullet_weekly_plans'),
          t.value('dashboard_bullet_blocks'),
          t.value('dashboard_bullet_analysis')
        ]
      })
      return true
    }
    return false
  }

  // Week Tuning Methods

  const focusOptions = computed(() =>
    TRAINING_BLOCK_FOCUSES.map((focus) => ({
      value: focus.value,
      label: t.value(`dashboard_focus_option_${focus.value.toLowerCase()}`)
    }))
  )

  const selectedFocus = computed(() => {
    const focus = weekFocus(selectedWeek.value) || selectedBlock.value?.primaryFocus
    return focusOptions.value.find((option) => option.value === focus)?.label ?? focus
  })

  // One at a time: saving the hours also rescales the TSS, which must not undo a TSS typed later.
  let weekSaves: Promise<unknown> = Promise.resolve()

  function patchWeek(weekId: string, body: object) {
    const save = weekSaves.then(() =>
      $fetch<any, string & {}>(`/api/plans/weeks/${weekId}`, {
        method: 'PATCH',
        body,
        // One that is never answered must not hold up the next
        timeout: 60_000
      })
    )
    weekSaves = save.catch(() => {})
    return save
  }

  async function updateWeekFocus(value: string) {
    if (!selectedWeek.value) return

    const focus = focusOptions.value.find((option) => option.value === value)

    if (!focus) return

    try {
      await patchWeek(selectedWeek.value.id, {
        focusKey: focus.value,

        focusLabel: focus.label,

        isRecovery: focus.value === 'RECOVERY'
      })

      emit('refresh')

      toast.add({ title: t.value('dashboard_focus_updated'), color: 'success' })
    } catch (e) {
      toast.add({ title: t.value('dashboard_focus_update_failed'), color: 'error' })
    }
  }

  /** The number in a target field, or null when the field was emptied. */
  const parseTarget = (value: unknown) => {
    const target = value === '' || value == null ? NaN : Number(value)
    return Number.isFinite(target) ? target : null
  }

  async function updateWeekVolume(value: unknown) {
    const hours = parseTarget(value)
    if (!selectedWeek.value || hours === null) return

    const minutes = Math.round(hours * 60)
    if (minutes === 0 && hasOpenGeneratedWorkouts(selectedWeek.value)) {
      // Closed, so that the field shows the stored hours again after a cancellation.
      showWeekTargets.value = false
      showWeekOffModal.value = true
      return
    }
    await saveWeekVolume(minutes)
  }

  /** Whether a week off would remove workouts, see `saveWeekOff` on the server. */
  function hasOpenGeneratedWorkouts(week: any) {
    const today = getUserLocalDate().getTime()
    return (week.workouts || []).some(
      (w: any) =>
        w.managedBy !== 'USER' &&
        !w.completed &&
        !['COMPLETED', 'SKIPPED'].includes(w.completionStatus) &&
        !w.completedWorkouts?.length &&
        new Date(w.date).getTime() >= today
    )
  }

  async function confirmWeekOff() {
    savingWeekOff.value = true
    await saveWeekVolume(0)
    savingWeekOff.value = false
    showWeekOffModal.value = false
  }

  async function saveWeekVolume(minutes: number) {
    if (!selectedWeek.value) return

    try {
      await patchWeek(selectedWeek.value.id, { volumeTargetMinutes: minutes })

      emit('refresh')

      toast.add({ title: t.value('dashboard_volume_updated'), color: 'success' })
    } catch (e) {
      toast.add({ title: t.value('dashboard_volume_update_failed'), color: 'error' })
    }
  }

  async function updateWeekTss(value: unknown) {
    const tss = parseTarget(value)
    if (!selectedWeek.value || tss === null) return

    try {
      await patchWeek(selectedWeek.value.id, { tssTarget: tss })

      emit('refresh')

      toast.add({ title: t.value('dashboard_tss_updated'), color: 'success' })
    } catch (e) {
      toast.add({ title: t.value('dashboard_tss_update_failed'), color: 'error' })
    }
  }

  async function toggleWeekRecovery() {
    if (!selectedWeek.value) return

    try {
      const newState = !selectedWeek.value.isRecovery

      await patchWeek(selectedWeek.value.id, { isRecovery: newState })

      emit('refresh')

      toast.add({
        title: newState
          ? t.value('dashboard_week_set_recovery')
          : t.value('dashboard_week_set_training'),

        color: 'success'
      })
    } catch (e) {
      toast.add({ title: t.value('dashboard_week_type_failed'), color: 'error' })
    }
  }

  let independentRequest = 0

  async function fetchIndependentWorkouts() {
    // Only the answer for the week on screen counts.
    const request = ++independentRequest
    const week = selectedWeek.value

    if (!showIndependentWorkouts.value || !week) {
      fetchingIndependent.value = false
      return
    }

    fetchingIndependent.value = true

    try {
      const workouts = await $fetch<any, string & {}>('/api/planned-workouts', {
        query: {
          startDate: week.startDate,

          endDate: week.endDate,

          independentOnly: true
        }
      })

      if (request === independentRequest) independentWorkouts.value = workouts
    } catch (e) {
      console.error('Failed to fetch independent workouts', e)
    } finally {
      if (request === independentRequest) fetchingIndependent.value = false
    }
  }

  watch([showIndependentWorkouts, selectedWeekId], () => {
    independentWorkouts.value = []
    void fetchIndependentWorkouts()
  })

  const visibleWorkouts = computed(() => {
    if (!selectedWeek.value) return []

    const baseWorkouts = selectedWeek.value.workouts || []

    if (!showIndependentWorkouts.value) return baseWorkouts

    const baseIds = new Set(baseWorkouts.map((w: any) => w.id))

    const extras = independentWorkouts.value

      .filter((w: any) => !baseIds.has(w.id))

      .map((w: any) => ({
        ...w,

        isIndependent: true,

        syncStatus: w.syncStatus || 'LOCAL_ONLY'
      }))

    return [...baseWorkouts, ...extras].sort(
      (a: any, b: any) => new Date(a.date).getTime() - new Date(b.date).getTime()
    )
  })

  // Background Task Monitoring

  const { refresh: refreshRuns } = useUserRuns()

  const { onTaskCompleted, onTaskFailed } = useUserRunsState()

  const plannedWorkoutIdFromRun = (run: { tags?: string[] }) => {
    const tag = run.tags?.find((entry) => entry.startsWith('planned-workout:'))
    return tag ? tag.slice('planned-workout:'.length) : null
  }

  /** What the running "Generate all" asked for, to say at its end what it did not get. */
  const batchNames = new Map<string, string>()
  const batchMissing = new Set<string>()
  let batchReason: string | undefined

  const finishBatchStructureWorkout = (workoutId: string | null, generated: boolean) => {
    if (!workoutId || !pendingBatchStructureWorkoutIds.value.has(workoutId)) return
    if (!generated) batchMissing.add(workoutId)
    const next = new Set(pendingBatchStructureWorkoutIds.value)
    next.delete(workoutId)
    pendingBatchStructureWorkoutIds.value = next
    if (next.size === 0) {
      generatingAllStructures.value = false
      reportMissingFromBatch()
    }
  }

  const BATCH_RECHECK_MS = 15000
  const batchRechecks = new Set<ReturnType<typeof setTimeout>>()
  onScopeDispose(() => batchRechecks.forEach((timer) => clearTimeout(timer)))

  /** Settles a workout of the batch by its saved steps, unless another run still works on them. */
  async function checkBatchStructureWorkout(workoutId: string | null) {
    if (!workoutId || !pendingBatchStructureWorkoutIds.value.has(workoutId)) return
    try {
      const { workout, structureGenerationInFlight } = await $fetch<any, string & {}>(
        `/api/workouts/planned/${workoutId}`
      )
      if (structureGenerationInFlight) {
        // Its end can go unnoticed here: an adjustment is another task, and a lost run never ends.
        const timer = setTimeout(() => {
          batchRechecks.delete(timer)
          void checkBatchStructureWorkout(workoutId)
        }, BATCH_RECHECK_MS)
        batchRechecks.add(timer)
        return
      }
      finishBatchStructureWorkout(workoutId, !!workout?.structuredWorkout)
    } catch (error) {
      console.error('[Dashboard] Failed to check the generated steps', error)
      finishBatchStructureWorkout(workoutId, false)
    }
  }

  function reportMissingFromBatch() {
    if (!batchMissing.size) return
    const total = batchNames.size
    const done = total - batchMissing.size
    const summary = t.value('dashboard_batch_missing', {
      done,
      total,
      workouts: [...batchMissing].map((id) => batchNames.get(id)).join(', ')
    })
    toast.add({
      title: t.value(done ? 'dashboard_batch_incomplete' : 'dashboard_batch_failed'),
      description: [summary, batchReason].filter(Boolean).join(' '),
      color: done ? 'warning' : 'error',
      icon: 'i-ph-warning-circle-bold'
    })
  }

  const clearStructureSpinner = (workoutId: string | null) => {
    if (generatingStructureForWorkoutId.value === workoutId) {
      generatingStructureForWorkoutId.value = null
    }
  }

  const showNothingGenerated = (reason?: string) => {
    toast.add({
      title: t.value('dashboard_nothing_generated'),
      description:
        reason === 'PLAN_CHANGED'
          ? t.value('dashboard_plan_changed_description')
          : t.value('dashboard_nothing_generated_description'),
      color: 'neutral'
    })
  }

  // Listeners

  onTaskCompleted('generate-training-block', async (run) => {
    emit('refresh')

    generatingWorkouts.value = false

    generatingBlockId.value = null

    if (run.resultUnknown) return

    if (run.output?.skipped) {
      showNothingGenerated()
      return
    }

    toast.add({ title: t.value('dashboard_block_generated'), color: 'success' })
  })

  onTaskCompleted('generate-structured-workout', async (run) => {
    emit('refresh')
    // The plan does not hold the independent sessions, so their steps have to be loaded here.
    void fetchIndependentWorkouts()

    const workoutId = plannedWorkoutIdFromRun(run)
    clearStructureSpinner(workoutId)
    // A stale run was overtaken by a newer one or by an edit, and a result can be cleared.
    if (run.output && !run.output.stale) {
      finishBatchStructureWorkout(workoutId, run.output.success !== false)
    } else {
      await checkBatchStructureWorkout(workoutId)
    }
  })

  onTaskFailed(
    'generate-structured-workout',
    async (run) => {
      emit('refresh')

      const workoutId = plannedWorkoutIdFromRun(run)
      clearStructureSpinner(workoutId)
      finishBatchStructureWorkout(workoutId, false)
      if (run.status === 'CANCELED') {
        toast.add({ title: t.value('dashboard_structure_canceled'), color: 'neutral' })
        return
      }
      toast.add({
        title: t.value('dashboard_structure_failed'),
        description: run.error?.message || t.value('dashboard_structure_failed_description'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    },
    { statuses: GENERATION_FAILURE_STATUSES }
  )

  onTaskFailed(
    'generate-training-block',
    async (run) => {
      emit('refresh')
      generatingWorkouts.value = false
      generatingBlockId.value = null
      if (run.status === 'CANCELED') return
      toast.add({
        title: t.value('dashboard_block_failed'),
        description: t.value('dashboard_block_failed_description'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    },
    { statuses: GENERATION_FAILURE_STATUSES }
  )

  onTaskFailed(
    'adapt-training-plan',
    async (run) => {
      emit('refresh')
      adapting.value = null
      if (run.status === 'CANCELED') return
      toast.add({
        title: t.value('dashboard_adapt_failed'),
        description: run.error?.message || t.value('dashboard_adapt_failed_description'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    },
    { statuses: GENERATION_FAILURE_STATUSES }
  )

  onTaskFailed(
    'generate-weekly-plan',
    async (run) => {
      emit('refresh')
      void fetchIndependentWorkouts()
      generatingWorkouts.value = false
      if (run.status === 'CANCELED') return
      toast.add({
        title: t.value('dashboard_plan_failed'),
        description: run.error?.message || t.value('dashboard_plan_failed_description'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    },
    { statuses: GENERATION_FAILURE_STATUSES }
  )

  onTaskCompleted('adapt-training-plan', async (run) => {
    emit('refresh')
    void fetchIndependentWorkouts()

    adapting.value = null

    if (run.resultUnknown) return

    toast.add({
      title: t.value('dashboard_adapt_complete'),

      description: t.value('dashboard_plan_has_been_updated'),

      color: 'success'
    })
  })

  onTaskCompleted('generate-weekly-plan', async (run) => {
    emit('refresh')
    void fetchIndependentWorkouts()

    generatingWorkouts.value = false

    // The run of a later request reports the week that the athlete sees.
    if (run.resultUnknown || run.output?.reason === 'SUPERSEDED') return

    if (run.output?.skipped) {
      showNothingGenerated(run.output.reason)
      return
    }

    if (run.output?.success === false) {
      toast.add({
        title: t.value('dashboard_plan_not_updated'),
        description:
          run.output.reason === 'QUOTA_EXCEEDED'
            ? t.value('dashboard_weekly_limit_reached')
            : t.value('dashboard_no_workouts_saved'),
        color: 'error'
      })
      return
    }

    toast.add({
      title: t.value('dashboard_plan_updated'),
      description: t.value('dashboard_check_schedule'),
      color: 'info'
    })
  })

  // Computed

  const currentBlock = computed(() => {
    // Find block encompassing "today" in user's timezone

    const today = localDay.value

    const todayTime = today.getTime()

    return (
      props.plan.blocks.find((b: any) => {
        const start = new Date(b.startDate).getTime()

        const end = start + b.durationWeeks * 7 * 24 * 3600 * 1000 - 1

        return todayTime >= start && todayTime <= end
      }) || props.plan.blocks[0]
    )
  })

  const selectedBlock = computed(() => {
    return props.plan.blocks.find((b: any) => b.id === selectedBlockId.value)
  })

  const selectedWeek = computed(() => {
    return selectedBlock.value?.weeks.find((w: any) => w.id === selectedWeekId.value)
  })

  /** A generation leaves an explanation on every week. */
  const isUngeneratedBlock = computed(
    () =>
      !selectedBlock.value?.weeks.some((week: any) => week.explanation || week.workouts?.length > 0)
  )

  const isToday = (date: string) =>
    new Date(date).toISOString().slice(0, 10) === localDay.value.toISOString().slice(0, 10)

  const weekHeadline = computed(() => {
    const week = selectedWeek.value
    const block = selectedBlock.value
    return t.value(
      week.isRecovery ? 'dashboard_headline_recovery' : 'dashboard_headline_training',
      {
        block: block.name,
        week: block.weeks.indexOf(week) + 1,
        total: block.weeks.length
      }
    )
  })

  const weekTotals = computed(() => {
    const week = selectedWeek.value
    const workouts = (week?.workouts ?? []).filter(
      (w: any) => w.type !== 'Rest' && w.completionStatus !== 'SKIPPED'
    )
    const sum = (key: string) =>
      workouts.reduce((total: number, w: any) => total + (w[key] || 0), 0)
    return {
      tss: Math.round(sum('tss')),
      seconds: sum('durationSec'),
      targetTss: week?.tssTarget || 0,
      targetSeconds: (week?.volumeTargetMinutes || 0) * 60
    }
  })

  /** What is scheduled for the week, next to what the plan asks of it. */
  const weekLoad = computed(() => {
    const week = selectedWeek.value
    const { tss, seconds, targetSeconds } = weekTotals.value
    const formatVolume = (value: number) => (value ? formatDuration(value) : '0m')
    const volume = t.value('dashboard_planned_of_target', {
      planned: formatVolume(seconds),
      target: formatVolume(targetSeconds)
    })
    const load = tss
      ? t.value('dashboard_tss_of_target', {
          planned: formatNumber(tss),
          target: formatNumber(week.tssTarget)
        })
      : t.value('dashboard_tss_target_only', { target: formatNumber(week.tssTarget) })
    return `${volume} · ${load}`
  })

  /** A week that asks for clearly more than its own target, as long as it can still be changed. */
  const weekExcess = computed(() => {
    const week = selectedWeek.value
    if (!week || new Date(week.endDate) < localDay.value) return null
    const { tss, seconds, targetTss, targetSeconds } = weekTotals.value
    const isOver = (planned: number, target: number) => target > 0 && planned > target * 1.15
    const amount = [
      isOver(seconds, targetSeconds) && formatDuration(seconds - targetSeconds),
      isOver(tss, targetTss) && `${formatNumber(tss - targetTss)} TSS`
    ]
      .filter(Boolean)
      .join(' · ')
    if (!amount) return null
    return {
      title: t.value(week.isRecovery ? 'dashboard_over_recovery_target' : 'dashboard_over_target'),
      detail: t.value('dashboard_over_by', { amount }),
      message: t.value('dashboard_review_week_message', {
        start: formatShortDay(week.startDate),
        end: formatShortDay(week.endDate),
        amount
      })
    }
  })

  const planMenu = computed(() => {
    const item = (key: string, icon: string, onSelect: () => void) => ({
      label: t.value(key),
      icon,
      onSelect
    })
    const manage = [
      item('dashboard_overview', 'i-ph-list-bullets-bold', () => (showOverview.value = true)),
      item('dashboard_edit_structure', 'i-ph-stack-plus-bold', () => {
        showTimelineEditor.value = true
      }),
      item('dashboard_adapt', 'i-ph-sliders-horizontal-bold', () => (showAdaptModal.value = true))
    ]
    if (!props.plan.isTemplate && !props.plan.hasBeenSavedAsTemplate) {
      manage.push(
        item('dashboard_save_template_title', 'i-ph-bookmark-simple-bold', () => {
          showSaveTemplateModal.value = true
        })
      )
    }
    return [
      manage,
      props.pageActions ?? [],
      [
        {
          ...item('dashboard_abandon_plan', 'i-ph-trash-bold', () => {
            showAbandonModal.value = true
          }),
          color: 'error' as const
        }
      ]
    ]
  })

  const weekMenu = computed(() => {
    const actions = [
      ...(!selectedWeek.value || isRestWeek(selectedWeek.value)
        ? []
        : [
            {
              label: t.value('dashboard_plan_with_ai'),
              disabled: generatingWorkouts.value,
              icon: 'i-ph-sparkle-bold',
              onSelect: () => {
                showAIPlanModal.value = true
              }
            }
          ]),
      {
        label: t.value('dashboard_week_targets'),
        icon: 'i-ph-pencil-simple-bold',
        onSelect: () => {
          showWeekTargets.value = true
        }
      }
    ]
    if (visibleWorkouts.value.some(canGenerateStructure)) {
      actions.push({
        label: t.value('dashboard_generate_all_structure'),
        icon: 'i-ph-chart-bar-bold',
        onSelect: () => void generateAllStructureForWeek()
      })
    }
    actions.push({
      label: t.value(
        showIndependentWorkouts.value
          ? 'dashboard_hide_independent'
          : 'dashboard_independent_tooltip'
      ),
      icon: showIndependentWorkouts.value ? 'i-ph-eye-slash-bold' : 'i-ph-eye-bold',
      onSelect: () => {
        showIndependentWorkouts.value = !showIndependentWorkouts.value
      }
    })
    return [actions]
  })

  // Helpers
  const { formatLocalizedDate } = useLocalizedDate()

  function formatShortDay(d: string) {
    return formatLocalizedDate(d, { month: 'short', day: 'numeric', timeZone: 'UTC' })
  }

  // Calendar days are stored at UTC midnight
  function formatTargetDate(d: string) {
    if (!d) return ''
    const isUtcMidnight = new Date(d).getTime() % (24 * 60 * 60 * 1000) === 0
    return formatLocalizedDate(d, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: isUtcMidnight ? 'UTC' : timezone.value
    })
  }

  function isLocalWorkout(workout: any) {
    return (
      workout.syncStatus === 'LOCAL_ONLY' ||
      (workout.externalId &&
        (workout.externalId.startsWith('ai_gen_') || workout.externalId.startsWith('ai-gen-')))
    )
  }

  function onDragStart(event: DragEvent, workout: any) {
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData('text/plain', workout.id)
    }
    draggingId.value = workout.id
  }

  function findWorkoutById(workoutId: string) {
    // Find source in either list
    let sourceWorkout = selectedWeek.value?.workouts?.find((w: any) => w.id === workoutId)
    if (!sourceWorkout) {
      sourceWorkout = independentWorkouts.value.find((w: any) => w.id === workoutId)
    }
    return sourceWorkout
  }

  async function moveWorkout(sourceId: string, targetWorkout: any) {
    if (sourceId === targetWorkout.id) return

    const sourceWorkout = findWorkoutById(sourceId)

    if (!sourceWorkout) return

    // An independent row is a copy; the date has to change in the list it is built from.
    const target = findWorkoutById(targetWorkout.id) ?? targetWorkout

    // Optimistic Swap Dates
    const sourceDate = sourceWorkout.date
    const targetDate = target.date
    if (new Date(sourceDate).getTime() === new Date(targetDate).getTime()) return

    // Swap in UI (mutating reactive objects)
    sourceWorkout.date = targetDate
    target.date = sourceDate

    // Call API
    try {
      await $fetch<any, string & {}>(`/api/workouts/planned/${sourceId}/move`, {
        method: 'POST',
        body: { targetDate, targetWorkoutId: target.id, sourceDate }
      })
      toast.add({ title: t.value('dashboard_workout_moved'), color: 'success' })
      emit('refresh')
    } catch (error) {
      // Revert on fail
      sourceWorkout.date = sourceDate
      target.date = targetDate
      toast.add({
        title: t.value('dashboard_move_failed'),
        description: serverError(error),
        color: 'error'
      })
      // The workouts may have been moved elsewhere in the meantime.
      emit('refresh')
    }
  }

  async function onDrop(event: DragEvent, targetWorkout: any) {
    const sourceId = draggingId.value
    draggingId.value = null
    if (!sourceId) return
    await moveWorkout(sourceId, targetWorkout)
  }

  /** The nearest workout on another day: a move swaps days, which two of one day have in common. */
  function findStepTarget(index: number, step: -1 | 1) {
    const day = new Date(visibleWorkouts.value[index]?.date).getTime()
    for (let i = index + step; visibleWorkouts.value[i]; i += step) {
      if (new Date(visibleWorkouts.value[i].date).getTime() !== day) return visibleWorkouts.value[i]
    }
    return undefined
  }

  async function moveByStep(index: number, step: -1 | 1) {
    const source = visibleWorkouts.value[index]
    const target = findStepTarget(index, step)
    if (source && target) await moveWorkout(source.id, target)
  }

  async function linkWorkout(workout: any) {
    if (!selectedWeek.value?.id) return
    try {
      console.log('[Dashboard] Linking workout to week', {
        workoutId: workout.id,
        weekId: selectedWeek.value.id
      })
      await $fetch<any, string & {}>(`/api/workouts/planned/${workout.id}/link`, {
        method: 'POST',
        body: { trainingWeekId: selectedWeek.value.id }
      })

      // Optimistically remove from independent list
      independentWorkouts.value = independentWorkouts.value.filter((w) => w.id !== workout.id)

      emit('refresh')
      toast.add({ title: t.value('dashboard_workout_linked'), color: 'success' })
    } catch (e) {
      console.error('[Dashboard] Link failed', e)
      toast.add({ title: t.value('dashboard_link_failed'), color: 'error' })
    }
  }

  async function unlinkWorkout(workout: any) {
    const weekId = selectedWeekId.value
    try {
      console.log('[Dashboard] Unlinking workout', { workoutId: workout.id })
      await $fetch<any, string & {}>(`/api/workouts/planned/${workout.id}/unlink`, {
        method: 'POST'
      })

      // Optimistically add to independent list if showing
      if (showIndependentWorkouts.value && selectedWeekId.value === weekId) {
        if (!independentWorkouts.value.some((w) => w.id === workout.id)) {
          independentWorkouts.value.push({ ...workout })
        }
      }

      emit('refresh')
      toast.add({ title: t.value('dashboard_workout_unlinked'), color: 'success' })
    } catch (e) {
      console.error('[Dashboard] Unlink failed', e)
      toast.add({ title: t.value('dashboard_unlink_failed'), color: 'error' })
    }
  }

  async function generateWorkoutsForBlock() {
    if (!selectedBlockId.value) return

    const blockId = selectedBlockId.value
    console.log('[Dashboard] Starting generateWorkoutsForBlock', { blockId })
    generatingWorkouts.value = true
    generatingBlockId.value = blockId

    try {
      const response: any = await $fetch<any, string & {}>('/api/plans/generate-block', {
        method: 'POST',
        body: { blockId }
      })
      console.log('[Dashboard] API response for generate-block', response)
      refreshRuns()

      toast.add({
        title: t.value('dashboard_generation_started'),
        description: t.value('dashboard_designing_block'),
        color: 'info'
      })
    } catch (error: any) {
      console.error('[Dashboard] API error for generate-block', error)
      generatingWorkouts.value = false
      generatingBlockId.value = null

      if (
        handleQuotaError(
          error,
          t.value('dashboard_phase_initialization'),
          t.value('dashboard_phase_upgrade')
        )
      ) {
        return
      }

      toast.add({
        title: t.value('dashboard_generation_failed'),
        description: serverError(error) || t.value('dashboard_trigger_generation_failed'),
        color: 'error'
      })
    }
  }

  async function generateStructureForWorkout(workoutId: string) {
    generatingStructureForWorkoutId.value = workoutId
    try {
      console.log('[Dashboard] Generating structure for workout', { workoutId })
      await $fetch<any, string & {}>(`/api/workouts/planned/${workoutId}/generate-structure`, {
        method: 'POST'
      })
      refreshRuns()

      toast.add({
        title: t.value('dashboard_generating'),
        description: t.value('dashboard_designing_workout'),
        color: 'info'
      })
    } catch (error: any) {
      console.error('[Dashboard] Structure generation failed', error)

      if (
        handleQuotaError(
          error,
          t.value('dashboard_workout_design'),
          t.value('dashboard_workout_design_upgrade'),
          'generate_structured_workout'
        )
      ) {
        clearStructureSpinner(workoutId)
        return
      }

      toast.add({
        title: t.value('dashboard_generation_failed'),
        description: serverError(error) || t.value('dashboard_structure_request_failed'),
        color: 'error'
      })
      clearStructureSpinner(workoutId)
    }
  }

  /** The sessions that still need steps, without the skipped and the completed ones. */
  function canGenerateStructure(w: any) {
    return (
      !w.structuredWorkout &&
      w.type !== 'Rest' &&
      w.type !== 'Active Recovery' &&
      w.completionStatus !== 'SKIPPED' &&
      !w.completed &&
      w.completionStatus !== 'COMPLETED'
    )
  }

  async function generateAllStructureForWeek() {
    // What is already being generated is not asked for again.
    const pendingWorkouts = visibleWorkouts.value.filter(
      (w: any) =>
        canGenerateStructure(w) &&
        !pendingBatchStructureWorkoutIds.value.has(w.id) &&
        generatingStructureForWorkoutId.value !== w.id
    )
    console.log('[Dashboard] generateAllStructureForWeek', { count: pendingWorkouts.length })

    if (pendingWorkouts.length === 0) return

    if (!generatingAllStructures.value) {
      batchNames.clear()
      batchMissing.clear()
      batchReason = undefined
    }
    for (const w of pendingWorkouts) {
      batchNames.set(w.id, `${w.title} (${formatShortDay(w.date)})`)
      batchMissing.delete(w.id)
    }
    generatingAllStructures.value = true
    pendingBatchStructureWorkoutIds.value = new Set([
      ...pendingBatchStructureWorkoutIds.value,
      ...pendingWorkouts.map((w: { id: string }) => w.id)
    ])
    toast.add({
      title: t.value('dashboard_batch_started'),
      description: t.value('dashboard_batch_designing', { count: pendingWorkouts.length }),
      color: 'info'
    })

    // Process in batches of 3 to avoid overwhelming the server/LLM
    const batchSize = 3
    let accepted = 0
    for (let i = 0; i < pendingWorkouts.length; i += batchSize) {
      const batch = pendingWorkouts.slice(i, i + batchSize)
      const results = await Promise.allSettled(
        batch.map((w: any) =>
          $fetch<any, string & {}>(`/api/workouts/planned/${w.id}/generate-structure`, {
            method: 'POST'
          })
        )
      )
      accepted += results.filter((r) => r.status === 'fulfilled').length
      const errors = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []))

      // Over the quota, no further request would be taken.
      const stopped = errors.some((error) =>
        handleQuotaError(
          error,
          t.value('dashboard_batch_design'),
          t.value('dashboard_batch_limit'),
          'generate_structured_workout'
        )
      )
      if (errors.length && !stopped) batchReason = serverError(errors[0])

      results.forEach((result, index) => {
        if (result.status === 'rejected') finishBatchStructureWorkout(batch[index].id, false)
      })

      if (stopped) {
        for (const w of pendingWorkouts.slice(i + batchSize)) {
          finishBatchStructureWorkout(w.id, false)
        }
        break
      }
    }

    if (!accepted) return
    refreshRuns()

    toast.add({
      title: t.value('dashboard_generation_queued'),
      description: t.value('dashboard_waiting_for_ai'),
      color: 'info'
    })
  }

  /** The current block, or the first one of a plan that starts later. */
  const blockToRegenerate = computed(() => {
    const today = localDay.value.getTime()
    return [...props.plan.blocks]
      .sort((a: any, b: any) => a.order - b.order)
      .find(
        (b: any) => new Date(b.startDate).getTime() + b.durationWeeks * 7 * 24 * 3600 * 1000 > today
      )
  })

  function handleSettingsSaved(regenerate: boolean) {
    showAdaptModal.value = false
    emit('refresh')
    if (!regenerate || !blockToRegenerate.value) return
    selectedBlockId.value = blockToRegenerate.value.id
    void generateWorkoutsForBlock()
  }

  async function adaptPlan(type: string) {
    adapting.value = type
    try {
      console.log('[Dashboard] Adapting plan', { type })
      await $fetch<any, string & {}>('/api/plans/adapt', {
        method: 'POST',
        body: {
          planId: props.plan.id,
          adaptationType: type
        }
      })
      refreshRuns()

      toast.add({
        title: t.value('dashboard_adapt_started'),
        description: t.value('dashboard_recalculating'),
        color: 'success'
      })

      showAdaptModal.value = false
    } catch (error: any) {
      console.error('[Dashboard] Adaptation failed', error)

      if (
        handleQuotaError(
          error,
          t.value('dashboard_dynamic_adaptation'),
          t.value('dashboard_adaptation_upgrade')
        )
      ) {
        adapting.value = null
        return
      }

      toast.add({
        title: t.value('dashboard_adapt_failed'),
        description: serverError(error) || t.value('dashboard_trigger_adaptation_failed'),
        color: 'error'
      })
      adapting.value = null
    }
  }

  async function confirmAbandon() {
    abandoning.value = true
    try {
      console.log('[Dashboard] Abandoning plan', { id: props.plan.id })
      await $fetch<any, string & {}>(`/api/plans/${props.plan.id}/abandon`, { method: 'POST' })
      toast.add({ title: t.value('dashboard_plan_abandoned'), color: 'success' })
      emit('refresh')
      showAbandonModal.value = false
    } catch (error: any) {
      console.error('[Dashboard] Abandon failed', error)
      toast.add({
        title: t.value('dashboard_abandon_failed'),
        description: error.message,
        color: 'error'
      })
    } finally {
      abandoning.value = false
    }
  }

  async function saveTemplate() {
    if (!templateName.value) {
      toast.add({ title: t.value('dashboard_name_required'), color: 'error' })
      return
    }

    savingTemplate.value = true
    try {
      console.log('[Dashboard] Saving plan as template', {
        id: props.plan.id,
        name: templateName.value
      })
      await $fetch<any, string & {}>(`/api/plans/${props.plan.id}/save-template`, {
        method: 'POST',
        body: {
          name: templateName.value,
          description: templateDescription.value
        }
      })
      toast.add({ title: t.value('dashboard_template_saved'), color: 'success' })
      showSaveTemplateModal.value = false
      emit('refresh')
    } catch (error: any) {
      console.error('[Dashboard] Save template failed', error)
      toast.add({
        title: t.value('dashboard_template_save_failed'),
        description: error.message,
        color: 'error'
      })
    } finally {
      savingTemplate.value = false
    }
  }

  async function generatePlanWithAI(instructions?: string, anchorWorkoutIds?: string[]) {
    if (!selectedBlockId.value || !selectedWeekId.value) return

    generatingWorkouts.value = true

    try {
      console.log('[Dashboard] Starting generate-ai-week', { weekId: selectedWeekId.value })
      await $fetch<any, string & {}>('/api/plans/generate-ai-week', {
        method: 'POST',
        timeout: 60_000,
        body: {
          blockId: selectedBlockId.value,
          weekId: selectedWeekId.value,
          instructions,
          anchorWorkoutIds
        }
      })
      showAIPlanModal.value = false
      refreshRuns()

      toast.add({
        title: t.value('dashboard_plan_generation_started'),
        description: t.value(
          instructions ? 'dashboard_redesigning_week' : 'dashboard_designing_week'
        ),
        color: 'success'
      })
    } catch (error: any) {
      console.error('[Dashboard] AI planning failed', error)

      if (
        handleQuotaError(
          error,
          t.value('dashboard_week_planning'),
          t.value('dashboard_week_planning_upgrade')
        )
      ) {
        showAIPlanModal.value = false
        generatingWorkouts.value = false
        return
      }

      toast.add({
        title: t.value('dashboard_generation_failed'),
        description: serverError(error) || t.value('dashboard_ai_planning_failed'),
        color: 'error'
      })
      generatingWorkouts.value = false
    }
  }

  async function publishWorkout(workout: any) {
    if (!workout.id) return
    publishingId.value = workout.id
    try {
      console.log('[Dashboard] Publishing workout to Intervals.icu', { id: workout.id })
      const response: any = await $fetch<any, string & {}>(
        `/api/workouts/planned/${workout.id}/publish`,
        {
          method: 'POST'
        }
      )
      if (response.success && response.workout) {
        workout.syncStatus = response.workout.syncStatus
        workout.externalId = response.workout.externalId
        workout.lastSyncedAt = response.workout.lastSyncedAt
        toast.add({
          title: isLocalWorkout(workout)
            ? t.value('dashboard_published')
            : t.value('dashboard_updated'),
          description: response.message || t.value('dashboard_workout_synced'),
          color: 'success'
        })
      }
    } catch (error: any) {
      console.error('[Dashboard] Publish failed', error)
      toast.add({
        title: t.value('dashboard_sync_failed'),
        description: serverError(error) || t.value('dashboard_sync_failed_description'),
        color: 'error'
      })
    } finally {
      publishingId.value = null
    }
  }

  // Watchers to auto-select defaults
  watch(
    () => props.plan,
    (newPlan) => {
      console.log('[Dashboard] plan watcher triggered', {
        hasPlan: !!newPlan,
        blocksCount: newPlan?.blocks?.length
      })
      if (newPlan && newPlan.blocks.length > 0) {
        const currentBlockObj = newPlan.blocks.find((b: any) => b.id === selectedBlockId.value)

        if (currentBlockObj) {
          const weekExists = currentBlockObj.weeks.some((w: any) => w.id === selectedWeekId.value)
          if (!weekExists && currentBlockObj.weeks.length > 0) {
            const today = getUserLocalDate()
            const todayTime = today.getTime()
            const activeWeek = currentBlockObj.weeks.find((w: any) => {
              const start = new Date(w.startDate).getTime()
              const end = new Date(w.endDate).getTime()
              return todayTime >= start && todayTime <= end
            })
            selectedWeekId.value = activeWeek ? activeWeek.id : currentBlockObj.weeks[0].id
            console.log('[Dashboard] selectedWeekId updated (recovery)', {
              id: selectedWeekId.value
            })
          }
          return
        }

        const today = getUserLocalDate()
        const todayTime = today.getTime()
        const getBlockRange = (b: any) => {
          const start = new Date(b.startDate).getTime()
          const end = start + b.durationWeeks * 7 * 24 * 3600 * 1000 - 1
          return { start, end }
        }

        let targetBlock = newPlan.blocks[0]
        const activeBlock = newPlan.blocks.find((b: any) => {
          const { start, end } = getBlockRange(b)
          return todayTime >= start && todayTime <= end
        })

        if (activeBlock) {
          targetBlock = activeBlock
        } else {
          const firstBlock = newPlan.blocks[0]
          const lastBlock = newPlan.blocks[newPlan.blocks.length - 1]
          const { end: lastEnd } = getBlockRange(lastBlock)
          if (todayTime > lastEnd) {
            targetBlock = lastBlock
          } else {
            targetBlock =
              newPlan.blocks.find((b: any) => {
                const { end } = getBlockRange(b)
                return end >= todayTime
              }) || lastBlock
          }
        }

        selectedBlockId.value = targetBlock.id
        // console.log('[Dashboard] selectedBlockId initial set', { id: selectedBlockId.value })

        if (targetBlock.weeks.length > 0) {
          const currentWeek = targetBlock.weeks.find((w: any) => {
            const start = new Date(w.startDate).getTime()
            const end = new Date(w.endDate).getTime()
            return todayTime >= start && todayTime <= end
          })

          if (currentWeek) {
            selectedWeekId.value = currentWeek.id
          } else {
            const lastWeek = targetBlock.weeks[targetBlock.weeks.length - 1]
            const endLast = new Date(lastWeek.endDate).getTime()
            selectedWeekId.value = todayTime > endLast ? lastWeek.id : targetBlock.weeks[0].id
          }
          console.log('[Dashboard] selectedWeekId initial set', { id: selectedWeekId.value })
        }

        if (props.shouldAutoGenerate) {
          nextTick(() => {
            generateAllStructureForWeek()
            emit('generation-started')
          })
        }
      }
    },
    { immediate: true }
  )

  watch(selectedWeekId, (weekId) => {
    if (weekId) {
      trackPlanWeekSelect(weekId)
    }
  })

  watch(selectedBlockId, (newId) => {
    if (newId) {
      trackPlanBlockSelect(newId)
      console.log('[Dashboard] block manually changed', { newId })
      const block = props.plan.blocks.find((b: any) => b.id === newId)
      if (block && block.weeks.length > 0) {
        const weekInBlock = block.weeks.find((w: any) => w.id === selectedWeekId.value)
        if (!weekInBlock) {
          const today = getUserLocalDate()
          const todayTime = today.getTime()
          const currentWeek = block.weeks.find((w: any) => {
            return (
              new Date(w.startDate).getTime() <= todayTime &&
              new Date(w.endDate).getTime() >= todayTime
            )
          })
          selectedWeekId.value = currentWeek ? currentWeek.id : block.weeks[0].id
          console.log('[Dashboard] week reset due to block change', { id: selectedWeekId.value })
        }
      }
    }
  })
</script>
