<template>
  <UModal
    v-model:open="isOpen"
    :title="t('rec_title')"
    :ui="{
      content: 'sm:max-w-2xl z-[9999]',
      overlay: 'z-[9998]'
    }"
    :description="t('rec_desc')"
  >
    <template #body>
      <!-- A meal picked while another is applied would be discarded -->
      <div class="space-y-6 min-h-[300px]" :inert="confirming && savingWindow === shownWindow">
        <p class="text-xs font-medium text-muted">{{ recommendationSubtitle }}</p>

        <!-- Loading State -->
        <div v-if="loading" class="flex flex-col items-center justify-center py-12 space-y-4">
          <div class="relative">
            <UIcon name="i-ph-circle-notch-bold" class="size-12 animate-spin text-muted" />
            <div class="absolute inset-0 flex items-center justify-center">
              <UIcon name="i-ph-sparkle-bold" class="size-5 text-muted animate-pulse" />
            </div>
          </div>
          <div class="text-center">
            <p class="text-sm font-semibold text-highlighted">
              {{ activeLoadingStage.title }}
            </p>
            <p class="text-xs text-muted mt-1">{{ activeLoadingStage.subtitle }}</p>
          </div>
        </div>

        <!-- Options State -->
        <div v-else-if="recommendations && recommendations.length" class="space-y-4">
          <div v-if="dayPlannedCarbs != null" class="rounded-lg bg-muted p-3">
            <p class="text-xs font-medium text-muted">
              {{ t('daily_impact') }}
            </p>
            <div class="mt-2 grid grid-cols-3 gap-2 text-xs">
              <div>
                <p class="text-xs text-muted">{{ t('col_target') }}</p>
                <p class="font-semibold">
                  {{ formatNumber(dayTargetCarbs, 1, { trimZeros: true }) }} g
                </p>
              </div>
              <div>
                <p class="text-xs text-muted">{{ t('planned_now') }}</p>
                <p class="font-semibold">
                  {{ formatNumber(dayPlannedCarbs, 1, { trimZeros: true }) }} g
                </p>
              </div>
              <div>
                <p class="text-xs text-muted">
                  {{ t('horizon_legend_projected') }}
                </p>
                <p class="font-semibold">
                  {{ formatNumber(projectedDayCarbs, 1, { trimZeros: true }) }} g
                </p>
              </div>
            </div>
            <p class="mt-1 text-2xs text-muted">
              {{ t('remaining_after') }}
              <span class="font-semibold"
                >{{ formatNumber(projectedRemainingCarbs, 1, { trimZeros: true }) }} g</span
              >
              <span v-if="isMergedAssignment" class="ml-1">{{
                t('split_across', { count: assignmentCount })
              }}</span>
            </p>
          </div>
          <div class="flex items-start justify-between gap-3">
            <p class="text-xs text-muted font-medium">
              {{
                t('scaled_options', {
                  window: windowName || t('current_window'),
                  grams: targetCarbs
                })
              }}
            </p>
            <UButton
              size="xs"
              color="neutral"
              variant="ghost"
              icon="i-ph-arrows-clockwise-bold"
              :loading="loading || loadingLlm"
              @click="
                () => {
                  void regenerateRecommendations()
                }
              "
            >
              {{ t('regenerate') }}
            </UButton>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <NutritionMealOptionCard
              v-for="option in recommendations"
              :key="option.id || option.title"
              :option="option"
              :selected="selectedOption?.id === option.id && selectedOption?.title === option.title"
              @select="selectedOption = option"
            />
          </div>

          <!-- LLM Fallback Hint -->
          <div v-if="source === 'catalog'" class="flex justify-center pt-2">
            <UButton
              color="neutral"
              variant="ghost"
              size="xs"
              icon="i-ph-sparkle-bold"
              :loading="loadingLlm"
              @click="
                () => {
                  void getLlmRecommendations()
                }
              "
            >
              {{ t('ask_fresh') }}
            </UButton>
          </div>
        </div>

        <!-- Error / Empty State -->
        <div v-else class="flex flex-col items-center justify-center py-12 text-center">
          <UIcon
            :name="failure ? 'i-ph-warning-circle-bold' : 'i-ph-magnifying-glass-bold'"
            class="size-5 shrink-0 text-muted mb-4"
          />
          <p class="text-sm font-semibold">{{ failure?.title ?? t('no_matches') }}</p>
          <p class="text-xs text-muted mt-1 max-w-xs">
            {{ failure?.description ?? t('no_matches_desc') }}
          </p>
          <UButton
            v-if="failure"
            class="mt-6"
            color="primary"
            icon="i-ph-arrows-clockwise-bold"
            :loading="loadingLlm"
            @click="
              () => {
                void retryRequest()
              }
            "
          >
            {{ t('regenerate') }}
          </UButton>
          <UButton
            v-else
            class="mt-6"
            color="primary"
            icon="i-ph-sparkle-bold"
            :loading="loadingLlm"
            @click="
              () => {
                void getLlmRecommendations()
              }
            "
          >
            {{ t('ask_ai_rec') }}
          </UButton>
        </div>
      </div>
    </template>

    <template #footer>
      <div v-if="selectedOption" class="me-auto min-w-0 text-left">
        <p class="text-xs font-medium text-muted">{{ t('selected') }}</p>
        <p class="max-w-[200px] truncate text-xs font-semibold">{{ selectedOption.title }}</p>
      </div>
      <UButton
        color="neutral"
        variant="outline"
        @click="
          () => {
            isOpen = false
          }
        "
      >
        {{ $t({ key: 'library_cancel', ns: 'common' }) }}
      </UButton>
      <UButton
        color="primary"
        :disabled="!selectedOption"
        :loading="confirming"
        @click="
          () => {
            void confirmSelection()
          }
        "
      >
        {{ t('apply_to_plan') }}
      </UButton>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { useUserRunsState } from '~/composables/useUserRuns'

  const { errorText } = useServerMessage()

  const { t } = useTranslate('nutrition')
  const { showQuotaPaywall } = useQuotaPaywall()

  const props = defineProps<{
    date: string
    targetCarbs: number
    targetProtein?: number
    targetKcal?: number
    windowType?: string
    windowKey?: string
    slotName?: string
    /** The saved meal to replace. It keeps its window, also one that the day no longer has. */
    planMealId?: string | null
    /** That meal as the athlete saw it. When it has changed since, it is not replaced. */
    planMealTitle?: string
    planMealStatus?: string
    planMealSavedAt?: string | null
    /** The sessions of the window, which its key can lose when training changes. */
    plannedWorkoutIds?: string[]
    windowAssignments?: Array<{
      windowType: string
      slotName?: string
      label?: string
      targetCarbs?: number
      targetProtein?: number
      targetKcal?: number
      plannedWorkoutIds?: string[]
      /** The saved meal that the window shows, if any */
      seenMeals?: Array<{
        id: string
        title?: string
        status?: string
        savedAt?: string | null
      }>
    }>
    /** The figures of the day. Without them the effect on the day is not shown. */
    dayTargetCarbs?: number
    dayPlannedCarbs?: number
    currentAssignedCarbs?: number
  }>()

  const emit = defineEmits(['updated'])

  const isOpen = defineModel<boolean>('open', { default: false })
  const toast = useToast()
  const loading = ref(false)
  const loadingLlm = ref(false)
  const confirming = ref(false)
  const savingWindow = ref<unknown>(null)
  const recommendations = ref<any[]>([])
  const source = ref<'catalog' | 'llm'>('catalog')
  /** What the server sized the options for: less than the window's target once it is partly eaten. */
  const sizedCarbs = ref<number | null>(null)
  const selectedOption = ref<any>(null)
  /** Why the last request gave no answer. Not set when the answer was that nothing matches. */
  const failure = ref<{ title: string; description: string } | null>(null)
  let lastRequest: { forceLlm?: boolean; refresh?: boolean } = {}
  const currentRunId = ref<string | null>(null)
  // Every request takes a new number. An answer that arrives for an older one is dropped.
  let requestGeneration = 0
  const loadingStageIndex = ref(0)
  let loadingStageTimer: NodeJS.Timeout | null = null
  let loadingStageOrder: number[] = []
  const loadingStages = computed(() => [
    {
      title: t.value('stage1_t'),
      subtitle: t.value('stage1_s')
    },
    {
      title: t.value('stage2_t'),
      subtitle: t.value('stage2_s')
    },
    {
      title: t.value('stage3_t'),
      subtitle: t.value('stage3_s')
    },
    {
      title: t.value('stage4_t'),
      subtitle: t.value('stage4_s')
    },
    {
      title: t.value('stage5_t'),
      subtitle: t.value('stage5_s')
    },
    {
      title: t.value('stage6_t'),
      subtitle: t.value('stage6_s')
    },
    {
      title: t.value('stage7_t'),
      subtitle: t.value('stage7_s')
    },
    {
      title: t.value('stage8_t'),
      subtitle: t.value('stage8_s')
    },
    {
      title: t.value('stage9_t'),
      subtitle: t.value('stage9_s')
    },
    {
      title: t.value('stage10_t'),
      subtitle: t.value('stage10_s')
    },
    {
      title: t.value('stage11_t'),
      subtitle: t.value('stage11_s')
    },
    {
      title: t.value('stage12_t'),
      subtitle: t.value('stage12_s')
    },
    {
      title: t.value('stage13_t'),
      subtitle: t.value('stage13_s')
    },
    {
      title: t.value('stage14_t'),
      subtitle: t.value('stage14_s')
    },
    {
      title: t.value('stage15_t'),
      subtitle: t.value('stage15_s')
    },
    {
      title: t.value('stage16_t'),
      subtitle: t.value('stage16_s')
    },
    {
      title: t.value('stage17_t'),
      subtitle: t.value('stage17_s')
    }
  ])
  const activeLoadingStage = computed(() => {
    const indexFromOrder = loadingStageOrder[loadingStageIndex.value]
    const resolvedIndex = indexFromOrder ?? 0
    return loadingStages.value[resolvedIndex] || loadingStages.value[0]!
  })
  const assignmentCount = computed(() =>
    Array.isArray(props.windowAssignments) ? props.windowAssignments.length : 0
  )
  const isMergedAssignment = computed(() => assignmentCount.value > 1)
  const { windowName: nameOfWindow } = useFuelingWindowName()
  /** `windowType` is a type such as `PRE_WORKOUT`, or the key of a meal such as `DAILY_BASE:lunch`. */
  const windowName = computed(() => {
    if (!props.windowType) return ''
    return nameOfWindow({
      type: props.windowType.split(/[:#]/)[0]!,
      windowKey: props.windowType,
      slotName: props.slotName
    })
  })
  const recommendationSubtitle = computed(() => {
    if (isMergedAssignment.value) {
      return t.value('merged_subtitle', { grams: sizedCarbs.value ?? props.targetCarbs })
    }
    return t.value('window_carbs_subtitle', {
      window: windowName.value || t.value('strategic_meal'),
      grams: sizedCarbs.value ?? props.targetCarbs
    })
  })
  const projectedDayCarbs = computed(() => {
    if (!selectedOption.value) return Number(props.dayPlannedCarbs || 0)
    const selectedCarbs = Number(selectedOption.value?.totals?.carbs || 0)
    const currentlyAssigned = Number(props.currentAssignedCarbs || 0)
    return Math.max(
      0,
      Math.round(Number(props.dayPlannedCarbs || 0) - currentlyAssigned + selectedCarbs)
    )
  })
  const projectedRemainingCarbs = computed(() => {
    const target = Number(props.dayTargetCarbs || 0)
    if (!target) return 0
    return Math.round(target - projectedDayCarbs.value)
  })

  const { onTaskCompleted, onTaskFailed } = useUserRunsState()

  function stopLoadingStageRotation() {
    if (loadingStageTimer) {
      clearInterval(loadingStageTimer)
      loadingStageTimer = null
    }
  }

  function startLoadingStageRotation() {
    stopLoadingStageRotation()
    loadingStageOrder = [...Array(loadingStages.value.length).keys()]
      .map((index) => ({ index, sort: Math.random() }))
      .sort((a, b) => a.sort - b.sort)
      .map(({ index }) => index)
    loadingStageIndex.value = 0
    loadingStageTimer = setInterval(() => {
      const nextIndex = loadingStageIndex.value + 1
      if (nextIndex >= loadingStageOrder.length) {
        loadingStageOrder = [...Array(loadingStages.value.length).keys()]
          .map((index) => ({ index, sort: Math.random() }))
          .sort((a, b) => a.sort - b.sort)
          .map(({ index }) => index)
        loadingStageIndex.value = 0
        return
      }
      loadingStageIndex.value = nextIndex
    }, 2800)
  }

  function runIdsMatch(expectedId: string | null, actualId: string) {
    if (!expectedId) return false
    return (
      actualId === expectedId ||
      actualId.startsWith(`${expectedId}.`) ||
      expectedId.startsWith(`${actualId}.`)
    )
  }

  function extractRecommendationsPayload(raw: any, depth = 0): any | null {
    if (!raw || depth > 4) return null

    if (Array.isArray(raw.recommendations)) {
      return raw
    }

    if (Array.isArray(raw.options)) {
      return {
        recommendations: raw.options,
        source: raw.source || 'llm',
        status: raw.status,
        message: raw.message,
        targetCarbs: raw.targetCarbs
      }
    }

    const nestedKeys = ['output', 'result', 'data', 'payload', 'recommendation', 'resultJson']
    for (const key of nestedKeys) {
      if (raw[key] != null) {
        const extracted = extractRecommendationsPayload(raw[key], depth + 1)
        if (extracted) return extracted
      }
    }

    return null
  }

  async function fetchRunOutput(runId: string) {
    console.log('[MealRecommendationModal] fetchRunOutput:start', { runId })
    try {
      const run = await ($fetch as any)(`/api/runs/${runId}`)
      console.log('[MealRecommendationModal] fetchRunOutput:success', {
        runId,
        status: run?.status,
        hasOutput: !!run?.output,
        outputKeys: run?.output ? Object.keys(run.output) : []
      })
      return run?.output
    } catch (error) {
      console.warn('[MealRecommendationModal] fetchRunOutput:error', { runId, error })
      return null
    }
  }

  async function applyRunOutput(run: { id: string; output?: any }) {
    console.log('[MealRecommendationModal] applyRunOutput:start', {
      runId: run.id,
      hasInlineOutput: !!run.output
    })
    const generation = requestGeneration
    const output = run.output ?? (await fetchRunOutput(run.id))
    // The socket and the poll can both bring the end of the run: the first one counts.
    if (generation !== requestGeneration || !runIdsMatch(currentRunId.value, run.id)) return
    if ((output?.reason ?? output?.output?.reason) === 'QUOTA_EXCEEDED') {
      await showQuotaExhausted()
      return
    }
    console.log('[MealRecommendationModal] applyRunOutput:rawOutput', output)
    const normalizedOutput = extractRecommendationsPayload(output)
    console.log('[MealRecommendationModal] applyRunOutput:resolvedOutput', {
      runId: run.id,
      hasOutput: !!output,
      outputKeys: output ? Object.keys(output) : [],
      normalizedKeys: normalizedOutput ? Object.keys(normalizedOutput) : [],
      recommendationsCount: normalizedOutput?.recommendations?.length
    })

    if (normalizedOutput?.recommendations) {
      showRecommendations(normalizedOutput)
      console.log('[MealRecommendationModal] applyRunOutput:appliedRecommendations', {
        count: recommendations.value.length,
        source: source.value
      })
    } else {
      console.warn('[MealRecommendationModal] applyRunOutput:noRecommendationsInOutput', {
        runId: run.id,
        status: output?.status,
        message: output?.message
      })
      // The model answered, but with nothing that fits the athlete
      const noMatch = (output?.reason ?? output?.output?.reason) === 'NO_MATCH'
      if (!noMatch || recommendations.value.length) {
        finishWithError(t.value('rec_failed'), t.value('rec_failed_desc'))
        return
      }
    }

    currentRunId.value = null
    loading.value = false
    loadingLlm.value = false
    console.log('[MealRecommendationModal] applyRunOutput:done', {
      loading: loading.value,
      loadingLlm: loadingLlm.value
    })
  }

  function showRecommendations(payload: {
    recommendations: any[]
    source?: 'catalog' | 'llm'
    targetCarbs?: number
  }) {
    sizedCarbs.value = payload.targetCarbs ?? null
    recommendations.value = payload.recommendations
    source.value = payload.source || 'catalog'
    selectedOption.value = null
  }

  async function showQuotaExhausted() {
    abandonRequest()
    // The paywall would open behind this window
    isOpen.value = false
    await showQuotaPaywall({ operation: 'meal_recommendation', reason: 'quota_exceeded' })
  }

  function abandonRequest() {
    requestGeneration += 1
    currentRunId.value = null
    loading.value = false
    loadingLlm.value = false
  }

  // Handle completion of the recommendation task
  onTaskCompleted('recommend-nutrition-meal', async (run) => {
    console.log('[MealRecommendationModal] onTaskCompleted:fired', {
      runId: run.id,
      status: run.status,
      taskIdentifier: run.taskIdentifier,
      hasOutput: !!run.output,
      currentRunId: currentRunId.value
    })
    if (!runIdsMatch(currentRunId.value, run.id)) {
      console.warn('[MealRecommendationModal] onTaskCompleted:runIdMismatch', {
        currentRunId: currentRunId.value,
        callbackRunId: run.id
      })
      return
    }

    if (run.status === 'COMPLETED') {
      await applyRunOutput(run)
      return
    }

    finishWithError(t.value('rec_failed'), t.value('rec_failed_desc'))
  })

  onTaskFailed('recommend-nutrition-meal', async (run) => {
    if (!runIdsMatch(currentRunId.value, run.id)) return
    finishWithError(t.value('rec_failed'), run.error?.message || t.value('rec_failed_desc'))
  })

  const shownWindow = computed(() =>
    [isOpen.value, props.date, props.windowKey || props.windowType, props.slotName].join('|')
  )

  // The window the dialog shows can also change while it stays open
  watch(shownWindow, () => {
    console.log('[MealRecommendationModal] context changed', { isOpen: isOpen.value })
    abandonRequest()
    recommendations.value = []
    sizedCarbs.value = null
    selectedOption.value = null
    failure.value = null
    if (!isOpen.value) {
      loadingStageIndex.value = 0
      stopLoadingStageRotation()
      return
    }

    // The server reuses a recent answer while targets, food eaten and dietary settings are the same
    void triggerRecommendations()
  })

  async function triggerRecommendations(request: typeof lastRequest = {}) {
    const { forceLlm = false, refresh = false } = request
    console.log('[MealRecommendationModal] triggerRecommendations:start', {
      forceLlm,
      date: props.date,
      windowType: props.windowType,
      slotName: props.slotName,
      targetCarbs: props.targetCarbs,
      targetProtein: props.targetProtein,
      targetKcal: props.targetKcal
    })
    const generation = ++requestGeneration
    lastRequest = request
    currentRunId.value = null
    selectedOption.value = null
    failure.value = null
    if (forceLlm) loadingLlm.value = true
    else loading.value = true
    startDeadline()

    try {
      const res = await ($fetch as any)('/api/nutrition/recommendations/meal', {
        method: 'POST',
        body: {
          date: props.date,
          // Send the specific window so its own unmet targets are used, not the first window
          // that happens to share this type.
          windowType: props.windowKey || props.windowType,
          forceLlm,
          refresh,
          targetCarbs: props.targetCarbs,
          targetProtein: props.targetProtein,
          targetKcal: props.targetKcal
        }
      })
      console.log('[MealRecommendationModal] triggerRecommendations:response', res)
      if (generation !== requestGeneration) return

      // A recent suggestion for the same window and targets is reused server-side, so read the
      // stored result rather than replaying a trigger run that has already finished.
      if (res.cached && res.recommendationId) {
        const stored = await ($fetch as any)(
          `/api/nutrition/recommendations/${res.recommendationId}`
        )
        if (generation !== requestGeneration) return
        const result = stored?.recommendation?.resultJson
        const payload =
          result?.reason === 'NO_MATCH'
            ? { ...result, recommendations: [] }
            : extractRecommendationsPayload(result)

        // Also an answer without options: the athlete can ask the model from there
        if (payload?.recommendations) {
          showRecommendations(payload)
          loading.value = false
          loadingLlm.value = false
          return
        }

        // Unusable cached payload — do not attach to its already-finished runId (spinner hang).
        // Bypass reuse once so the athlete still gets a fresh generation.
        if (!forceLlm) {
          console.warn(
            '[MealRecommendationModal] triggerRecommendations:unusableCachedResult, regenerating'
          )
          await triggerRecommendations({ forceLlm: true })
          return
        }

        loading.value = false
        loadingLlm.value = false
        recommendations.value = []
        return
      }

      if (res.runId) {
        currentRunId.value = res.runId
        console.log('[MealRecommendationModal] triggerRecommendations:setCurrentRunId', {
          currentRunId: currentRunId.value
        })
      } else {
        finishWithError(t.value('rec_failed'), t.value('rec_failed_desc'))
        console.warn('[MealRecommendationModal] triggerRecommendations:noRunId')
      }
    } catch (e: any) {
      if (generation !== requestGeneration) return
      if ((e?.statusCode ?? e?.status) === 429) {
        await showQuotaExhausted()
        return
      }
      finishWithError(t.value('rec_failed'), errorText(e) || t.value('rec_failed_desc'))
      console.error('[MealRecommendationModal] triggerRecommendations:error', e)
      console.error('Failed to trigger recommendations:', e)
    }
  }

  // Fallback: poll run status while waiting, in case WebSocket events are missed.
  // LLM generation frequently takes well beyond a few seconds, so this can't be a
  // single check — it needs to keep polling (with backoff) until the run finishes
  // or a terminal timeout is hit, otherwise the modal is stuck spinning forever.
  const POLL_INTERVALS_MS = [3000, 3000, 3000, 5000, 5000, 8000]
  const POLL_MAX_TOTAL_MS = 90000
  const TERMINAL_RUN_STATUSES = ['FAILED', 'CANCELED', 'TIMED_OUT']
  let pollTimer: ReturnType<typeof setTimeout> | null = null
  let deadlineTimer: ReturnType<typeof setTimeout> | null = null
  let pollAttempt = 0

  function stopPolling() {
    if (pollTimer) {
      clearTimeout(pollTimer)
      pollTimer = null
    }
    pollAttempt = 0
  }

  function stopDeadline() {
    if (deadlineTimer) {
      clearTimeout(deadlineTimer)
      deadlineTimer = null
    }
  }

  // Ends the wait also when the request or a status read never answers
  function startDeadline() {
    stopDeadline()
    deadlineTimer = setTimeout(() => {
      console.warn('[MealRecommendationModal] polling timed out', { runId: currentRunId.value })
      requestGeneration += 1
      currentRunId.value = null
      // The run may still finish, so a retry first looks for its answer
      lastRequest = {}
      finishWithError(t.value('still_working'), t.value('still_working_desc'))
    }, POLL_MAX_TOTAL_MS)
  }

  function schedulePoll() {
    const delay = POLL_INTERVALS_MS[Math.min(pollAttempt, POLL_INTERVALS_MS.length - 1)]
    pollAttempt += 1
    pollTimer = setTimeout(() => {
      void pollRunStatus()
    }, delay)
  }

  function finishWithError(title: string, description: string) {
    stopPolling()
    stopLoadingStageRotation()
    currentRunId.value = null
    loading.value = false
    loadingLlm.value = false
    failure.value = { title, description }
    toast.add({
      title,
      description,
      color: 'error',
      icon: 'i-ph-warning-circle-bold'
    })
  }

  async function pollRunStatus() {
    pollTimer = null

    const runId = currentRunId.value
    if (!isWaitingForRun.value || !runId) {
      stopPolling()
      return
    }

    try {
      console.log('[MealRecommendationModal] polling run status', { runId, attempt: pollAttempt })
      const run = await ($fetch as any)(`/api/runs/${runId}`)
      console.log('[MealRecommendationModal] polling run status response', {
        runId,
        status: run.status,
        hasOutput: !!run.output
      })
      if (runId !== currentRunId.value) return

      if (run.status === 'COMPLETED') {
        stopPolling()
        await applyRunOutput(run)
        return
      }

      if (TERMINAL_RUN_STATUSES.includes(run.status)) {
        finishWithError(t.value('rec_failed'), run.error?.message || t.value('rec_failed_desc'))
        return
      }
    } catch (e) {
      console.warn('[MealRecommendationModal] polling error', e)
      // Transient network/fetch error — keep polling rather than giving up.
      if (runId !== currentRunId.value) return
    }

    if (!isWaitingForRun.value) {
      stopPolling()
      return
    }

    schedulePoll()
  }

  const isWaitingForRun = computed(() => loading.value || loadingLlm.value)

  // The run ID arrives after the waiting state starts, so both are watched
  watch([isWaitingForRun, currentRunId], ([waiting, runId]) => {
    console.log('[MealRecommendationModal] waiting state changed', { waiting, runId })
    stopPolling()
    if (!waiting) stopDeadline()
    else if (runId) schedulePoll()
  })

  watch(loading, (val) => {
    if (val) {
      startLoadingStageRotation()
    } else {
      stopLoadingStageRotation()
      loadingStageIndex.value = 0
    }
  })

  onUnmounted(() => {
    requestGeneration += 1
    stopLoadingStageRotation()
    stopPolling()
    stopDeadline()
  })

  async function getLlmRecommendations() {
    console.log('[MealRecommendationModal] getLlmRecommendations clicked')
    await triggerRecommendations({ forceLlm: true })
  }

  async function regenerateRecommendations() {
    console.log('[MealRecommendationModal] regenerateRecommendations clicked')
    await triggerRecommendations({ refresh: true, forceLlm: source.value === 'llm' })
  }

  async function retryRequest() {
    await triggerRecommendations(lastRequest)
  }

  async function confirmSelection() {
    if (!selectedOption.value) return
    confirming.value = true
    const savedWindow = shownWindow.value
    savingWindow.value = savedWindow

    try {
      console.log('[MealRecommendationModal] confirmSelection:start', {
        date: props.date,
        windowType: props.windowType,
        slotName: props.slotName,
        windowAssignments: props.windowAssignments,
        selectedTitle: selectedOption.value?.title,
        selectedTotals: selectedOption.value?.totals
      })
      const response =
        props.planMealId && !isMergedAssignment.value
          ? await $fetch<any, string & {}>(`/api/nutrition/plan/meals/${props.planMealId}`, {
              method: 'PATCH',
              timeout: 60_000,
              body: {
                action: 'replace',
                meal: selectedOption.value,
                mealTitle: props.planMealTitle || undefined,
                mealStatus: props.planMealStatus || undefined,
                mealSavedAt: props.planMealSavedAt
              }
            })
          : await $fetch<any, string & {}>('/api/nutrition/plan/meal', {
              method: 'POST',
              timeout: 60_000,
              body: {
                date: props.date,
                windowType: props.windowType,
                windowKey: props.windowKey,
                slotName: props.slotName,
                plannedWorkoutIds: props.plannedWorkoutIds,
                windowAssignments: props.windowAssignments,
                // A window without a saved meal, or several windows
                seenMeals:
                  props.windowAssignments?.flatMap(({ seenMeals }) => seenMeals ?? []) ?? [],
                meal: selectedOption.value
              }
            })
      console.log('[MealRecommendationModal] confirmSelection:success', response)

      // The athlete may have closed the dialog and opened it for another window
      if (shownWindow.value === savedWindow) isOpen.value = false
      emit('updated')
    } catch (e: any) {
      console.error('Failed to confirm selection:', e)
      // The meal changed elsewhere: show what is there now.
      if ((e?.statusCode ?? e?.status) === 409) {
        if (shownWindow.value === savedWindow) isOpen.value = false
        emit('updated')
      }
      toast.add({
        title: t.value('apply_failed'),
        description: errorText(e) || t.value('apply_failed_desc'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    } finally {
      confirming.value = false
    }
  }
</script>
