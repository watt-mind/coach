<template>
  <UModal
    v-model:open="isOpen"
    :title="tr('daily_checkin_title', 'Daily Coach Check-In')"
    :description="
      viewingHistory
        ? entryDate
        : tr(
            'daily_checkin_description',
            'Answer a few quick questions so your coach can adapt today\'s guidance.'
          )
    "
  >
    <template #body>
      <div class="space-y-4">
        <!-- Header with Refreshing State -->
        <div
          v-if="isPending && localQuestions.length > 0"
          class="flex items-center justify-center gap-2 text-primary bg-primary/10 p-2 rounded-md mb-2"
        >
          <UIcon name="i-ph-circle-notch-bold" class="w-4 h-4 animate-spin" />
          <span class="text-xs font-medium">{{
            tr('daily_checkin_refreshing', 'Refreshing check-in...')
          }}</span>
        </div>

        <div
          v-if="loading || (isPending && !canEdit)"
          class="flex flex-col items-center justify-center py-8 space-y-4"
        >
          <UIcon name="i-ph-circle-notch-bold" class="w-10 h-10 animate-spin text-muted" />

          <div class="h-6 relative w-full text-center">
            <Transition
              mode="out-in"
              enter-active-class="transition duration-300 ease-out"
              enter-from-class="transform translate-y-2 opacity-0"
              enter-to-class="transform translate-y-0 opacity-100"
              leave-active-class="transition duration-300 ease-in"
              leave-from-class="transform translate-y-0 opacity-100"
              leave-to-class="transform -translate-y-2 opacity-0"
            >
              <p :key="currentLoadingMessage" class="text-sm text-muted absolute w-full left-0">
                {{ currentLoadingMessage }}
              </p>
            </Transition>
          </div>

          <UButton
            v-if="showManualRefresh"
            :label="tr('daily_checkin_retry_label', 'Taking too long? Click to retry')"
            variant="link"
            size="xs"
            color="neutral"
            @click="
              () => {
                void fetchToday()
              }
            "
          />
        </div>

        <div v-else-if="error || checkin?.status === 'FAILED'" class="text-center py-8">
          <UIcon name="i-ph-warning-circle-bold" class="w-10 h-10 text-error mx-auto mb-2" />
          <p class="text-error">
            {{
              error || checkin?.error || tr('daily_checkin_generation_failed', 'Generation failed')
            }}
          </p>
          <UButton
            :label="tr('daily_checkin_try_again', 'Try Again')"
            color="error"
            variant="soft"
            class="mt-4"
            @click="
              () => {
                void (loadFailed ? fetchToday() : generate(true))
              }
            "
          />
        </div>

        <div v-else-if="canEdit" class="space-y-4">
          <div
            v-if="viewingHistory || completedAnswersSummary.length || userNotes"
            class="rounded-xl bg-muted p-4"
          >
            <div class="flex items-center justify-between gap-3">
              <div>
                <p class="text-sm font-semibold text-success">
                  {{ entryDate || tr('daily_checkin_today_submission', "Today's submission") }}
                </p>
                <p class="mt-1 text-xs text-success">
                  {{
                    tr(
                      'daily_checkin_today_submission_desc',
                      'Edit your answers here, or delete this entry if it was submitted by mistake.'
                    )
                  }}
                </p>
              </div>
              <UButton
                v-if="checkin?.id && checkin?.status === 'COMPLETED'"
                color="error"
                variant="ghost"
                size="xs"
                icon="i-ph-trash-bold"
                :loading="deleting"
                @click="
                  () => {
                    void deleteCheckin()
                  }
                "
              >
                {{ tr('daily_checkin_delete', 'Delete') }}
              </UButton>
            </div>
            <ul v-if="completedAnswersSummary.length" class="mt-3 space-y-1 text-sm text-success">
              <li v-for="entry in completedAnswersSummary" :key="entry">{{ entry }}</li>
            </ul>
            <p v-if="userNotes" class="mt-3 text-sm text-success">
              {{ tr('daily_checkin_notes_prefix', 'Notes:') }} {{ userNotes }}
            </p>
          </div>

          <div
            v-if="checkin?.openingRemark"
            class="text-sm text-default bg-muted p-4 rounded-lg flex gap-3 items-start"
          >
            <UIcon name="i-ph-chat-text-bold" class="w-6 h-6 text-muted shrink-0 mt-0.5" />
            <div class="leading-relaxed">
              {{ checkin.openingRemark }}
            </div>
          </div>

          <UCard
            v-for="q in localQuestions"
            :key="q.id"
            data-mouse-shortcut
            :ui="{ body: 'p-3 sm:p-6' }"
            class="cursor-pointer transition-all hover:ring-2 hover:ring-primary/25"
            :class="{ 'ring-2 ring-primary/25': isExpanded(q.id) }"
            @click="
              () => {
                void toggleExpand(q.id)
              }
            "
          >
            <div class="flex items-start justify-between gap-3">
              <button
                type="button"
                class="block flex-1 cursor-pointer text-left text-sm font-medium text-highlighted"
                :aria-expanded="isExpanded(q.id)"
              >
                {{ q.text }}
              </button>
              <UButton
                icon="i-ph-trash-bold"
                color="neutral"
                variant="ghost"
                size="xs"
                class="-mr-1 -mt-1"
                :aria-label="tr('daily_checkin_remove_question', 'Remove question')"
                @click.stop="removeQuestion(q.id)"
              />
            </div>

            <!-- Expanded Reasoning -->
            <div v-if="isExpanded(q.id)" class="mt-3 text-sm text-toned flex gap-2.5 items-start">
              <UIcon name="i-ph-lightbulb-bold" class="w-5 h-5 text-muted shrink-0 mt-0.5" />
              <div class="flex-1 leading-relaxed">
                <span class="font-medium text-highlighted block mb-0.5">
                  {{ tr('daily_checkin_coach_reasoning', "Coach's Reasoning") }}
                </span>
                {{ q.reasoning }}
              </div>
            </div>

            <div class="mt-3 flex justify-end" @click.stop>
              <URadioGroup
                v-model="answers[q.id]"
                :name="q.id"
                :aria-label="q.text"
                orientation="horizontal"
                :items="[
                  { label: tr('daily_checkin_answer_yes', 'Yes'), value: 'YES' },
                  { label: tr('daily_checkin_answer_no', 'No'), value: 'NO' }
                ]"
              />
            </div>
          </UCard>

          <!-- User Notes -->
          <UCard :ui="{ body: 'p-3 sm:p-6' }">
            <div class="space-y-3">
              <p class="text-sm font-medium text-highlighted block" aria-hidden="true">
                {{ tr('daily_checkin_share_label', 'Do you have anything to share?') }}
              </p>
              <UTextarea
                v-model="userNotes"
                :aria-label="tr('daily_checkin_share_label', 'Do you have anything to share?')"
                :placeholder="
                  tr(
                    'daily_checkin_share_placeholder',
                    'E.g., I feel tired today, I think I have the flu, etc.'
                  )
                "
                :rows="4"
                autoresize
                class="w-full"
              />
            </div>
          </UCard>

          <!-- AI Feedback Section -->
          <div class="flex justify-end pt-2">
            <AiFeedback
              v-if="checkin?.llmUsageId"
              :llm-usage-id="checkin.llmUsageId"
              :initial-feedback="checkin.feedback"
              :initial-feedback-text="checkin.feedbackText"
            />
          </div>
        </div>

        <div v-else class="text-center py-8">
          <p class="text-muted">
            {{ tr('daily_checkin_no_questions', 'No questions available.') }}
          </p>
          <UButton
            :label="tr('daily_checkin_generate', 'Generate')"
            color="primary"
            class="mt-4"
            @click="
              () => {
                void fetchToday()
              }
            "
          />
        </div>

        <div v-if="recentCheckins.length" class="rounded-xl border border-default p-4">
          <div class="flex items-center justify-between gap-2">
            <div>
              <p class="text-xs font-medium text-muted">
                {{ tr('daily_checkin_recent_header', 'Recent Check-ins') }}
              </p>
              <p class="mt-1 text-sm text-toned">
                {{
                  tr(
                    'daily_checkin_recent_desc',
                    'The check-ins you sent last stay here, so you can read them again.'
                  )
                }}
              </p>
            </div>
            <UButton
              color="neutral"
              variant="ghost"
              size="xs"
              :icon="showRecentCheckins ? 'i-ph-caret-up-bold' : 'i-ph-caret-down-bold'"
              @click="
                () => {
                  showRecentCheckins = !showRecentCheckins
                }
              "
            >
              {{
                showRecentCheckins
                  ? tr('daily_checkin_hide', 'Hide')
                  : tr('daily_checkin_show', 'Show')
              }}
            </UButton>
          </div>
          <div v-if="showRecentCheckins" class="mt-4 space-y-3">
            <button
              v-for="entry in recentCheckins"
              :key="entry.id"
              type="button"
              class="w-full rounded-xl border border-default px-4 py-3 text-left transition hover:border-primary/25"
              @click="
                () => {
                  void loadCheckinIntoEditor(entry)
                }
              "
            >
              <div class="flex items-center justify-between gap-2">
                <p class="text-sm font-medium text-highlighted">
                  {{ formatDateUTC(entry.date, 'EEE, MMM d') }}
                </p>
                <span class="text-xs text-muted">
                  {{
                    tr('daily_checkin_answers_count', '{count} answers', {
                      count: summarizeCheckin(entry).length
                    })
                  }}
                </span>
              </div>
              <p class="mt-1 text-xs text-muted">
                {{
                  summarizeCheckin(entry).slice(0, 2).join(' • ') ||
                  tr('daily_checkin_no_answers', 'No answers captured')
                }}
              </p>
            </button>
          </div>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex flex-col gap-3 w-full">
        <QuotaMeter operation="daily_checkin" />
        <div class="flex justify-between w-full items-center gap-2">
          <div class="flex items-center gap-2">
            <UButton
              v-if="viewingHistory"
              :label="t('daily_checkin_back_today')"
              color="neutral"
              variant="ghost"
              :loading="loading"
              @click="fetchToday()"
            />
            <UButton
              v-else-if="!loading && !isPending"
              :label="tr('daily_checkin_regenerate', 'Regenerate')"
              color="neutral"
              variant="ghost"
              :icon="isCheckinLocked ? 'i-ph-lock-simple-bold' : 'i-ph-arrows-clockwise-bold'"
              @click="
                () => {
                  void handleLockedAction({
                    operation: 'daily_checkin',
                    featureTitle: tr('daily_checkin_title', 'Daily Coach Check-In'),
                    onAllowed: () => generate(true)
                  })
                }
              "
            />
            <UBadge
              v-if="isCheckinLocked"
              color="warning"
              variant="subtle"
              size="xs"
              class="shrink-0 font-semibold"
            >
              {{ lockedTierLabel }}
            </UBadge>
            <UBadge
              v-else-if="checkinRemainingLabel"
              color="neutral"
              variant="subtle"
              size="xs"
              class="shrink-0 font-semibold"
            >
              {{ checkinRemainingLabel }}
            </UBadge>
          </div>
          <div class="flex gap-2 ml-auto">
            <UButton
              color="neutral"
              variant="outline"
              @click="
                () => {
                  isOpen = false
                }
              "
            >
              {{ tr('daily_checkin_close', 'Close') }}
            </UButton>
            <UButton
              v-if="canEdit && !loading && !error"
              :label="tr('daily_checkin_save', 'Save Answers')"
              color="primary"
              :loading="submitting"
              @click="
                () => {
                  void submit()
                }
              "
            />
          </div>
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useIntervalFn } from '@vueuse/core'
  import { useTranslate } from '@tolgee/vue'
  import { GENERATION_FAILURE_STATUSES } from '~/utils/generation-outcome'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('dashboard')
  const { t: tCommon } = useTranslate('common')
  const tr = (key: string, fallback: string, params?: Record<string, any>) => {
    if (typeof t.value !== 'function') return fallback
    const translated = t.value(key, params)
    return translated === key ? fallback : translated
  }

  const props = defineProps<{
    open: boolean
  }>()

  const emit = defineEmits(['update:open'])

  const isOpen = computed({
    get: () => props.open,
    set: (value) => emit('update:open', value)
  })

  const loading = ref(false)
  const submitting = ref(false)
  const showManualRefresh = ref(false)
  const error = ref<string | null>(null)
  // The saved check-in is unknown, so trying again must not replace it
  const loadFailed = ref(false)
  // Moves on with every load and every opened entry; older answers are then dropped
  let editorVersion = 0
  const checkin = ref<any>(null)
  const regenerating = ref<{ id: string; updatedAt: string; startedAt: number } | null>(null)
  /** After this a job that has not touched the check-in is taken for lost. */
  const MAX_WAIT_MS = 5 * 60_000
  const answers = ref<Record<string, string>>({})
  const userNotes = ref('')
  // The note as last loaded, to tell an edited note from one that was never shown
  const loadedNotes = ref('')

  function loadNotes(notes: string | null | undefined) {
    loadedNotes.value = notes || ''
    userNotes.value = loadedNotes.value
  }
  const localQuestions = ref<any[]>([])
  const expandedQuestions = ref<Set<string>>(new Set())
  const recentCheckins = ref<any[]>([])
  const showRecentCheckins = ref(false)
  const deleting = ref(false)
  const { showQuotaPaywall, handleLockedAction, useOperationLockState } = useQuotaPaywall()
  const {
    locked: isCheckinLocked,
    lockedTierLabel,
    remainingLabel: checkinRemainingLabel
  } = useOperationLockState('daily_checkin')
  const toast = useToast()
  const { formatDateUTC } = useFormat()
  const { localDay } = useAthleteDay()
  const entryDate = computed(() =>
    checkin.value?.date ? formatDateUTC(checkin.value.date, 'EEE, MMM d, yyyy') : ''
  )
  const viewingHistory = computed(
    () =>
      Boolean(checkin.value?.date) &&
      new Date(checkin.value.date).getTime() !== localDay.value.getTime()
  )
  const { trackDailyCheckinStart, trackDailyCheckinComplete } = useAnalytics()

  const {
    message: currentLoadingMessage,
    start: startMessages,
    stop: stopMessages
  } = useLoadingMessages()

  const isPending = computed(() => {
    return checkin.value?.status === 'PENDING' || checkin.value?.status === 'PROCESSING'
  })
  const canEdit = computed(() =>
    Boolean(
      checkin.value?.id &&
      (checkin.value.status === 'COMPLETED' || (isPending.value && checkin.value.questions?.length))
    )
  )
  const completedAnswersSummary = computed(() =>
    summarizeCheckin({
      questions: localQuestions.value,
      userNotes: userNotes.value
    })
  )

  watch(
    () => loading.value || (isPending.value && !canEdit.value),
    (busy) => {
      if (busy) {
        startMessages()
      } else {
        stopMessages()
      }
    }
  )

  // Poll while pending
  const { pause: pausePoll, resume: resumePoll } = useIntervalFn(
    async () => {
      if (isOpen.value && isPending.value) {
        await fetchToday(true) // silent fetch
      }
    },
    3000,
    { immediate: false }
  )

  watch(isPending, (pending) => {
    if (pending) resumePoll()
    else pausePoll()
  })

  // Show manual refresh if taking too long (15s)
  let refreshTimer: NodeJS.Timeout | null = null
  watch(
    () => loading.value || isPending.value,
    (busy) => {
      if (busy) {
        showManualRefresh.value = false
        if (refreshTimer) clearTimeout(refreshTimer)
        refreshTimer = setTimeout(() => {
          showManualRefresh.value = true
        }, 15000)
      } else {
        showManualRefresh.value = false
        if (refreshTimer) clearTimeout(refreshTimer)
      }
    }
  )

  onBeforeUnmount(() => {
    if (refreshTimer) clearTimeout(refreshTimer)
  })

  function isExpanded(id: string) {
    return expandedQuestions.value.has(id)
  }

  function toggleExpand(id: string) {
    if (expandedQuestions.value.has(id)) {
      expandedQuestions.value.delete(id)
    } else {
      expandedQuestions.value.add(id)
    }
  }

  function removeQuestion(id: string) {
    localQuestions.value = localQuestions.value.filter((q) => q.id !== id)
    if (answers.value[id]) {
      const newAnswers = { ...answers.value }
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete newAnswers[id]
      answers.value = newAnswers
    }
  }

  // Background Task Monitoring
  const { refresh: refreshRuns } = useUserRuns()
  const { onTaskCompleted, onTaskFailed } = useUserRunsState()

  // Listeners
  onTaskCompleted('generate-daily-checkin', async (run) => {
    // Silent, so it keeps an unsaved note and an entry opened from the history
    const data = await fetchToday(true, true)
    if (data?.status === 'COMPLETED') {
      useCheckinStore().currentCheckin = data
    } else if (data?.status === 'FAILED' && data.id === checkin.value?.id) {
      error.value = tr('daily_checkin_generation_failed', 'Generation failed')
    }
  })

  onTaskFailed(
    'generate-daily-checkin',
    async (run) => {
      if (viewingHistory.value) return
      regenerating.value = null
      loading.value = false
      const message =
        run.error?.message || tr('daily_checkin_generation_failed', 'Generation failed')
      // A failed regeneration leaves the earlier questions and answers.
      const kept = await fetchToday(true, true)
      if (viewingHistory.value) return
      if (kept?.status === 'COMPLETED') {
        useCheckinStore().currentCheckin = kept
      } else {
        error.value = message
        if (checkin.value) checkin.value = { ...checkin.value, status: 'FAILED' }
      }
      if (run.status === 'CANCELED') return
      toast.add({
        title: tr('daily_checkin_failed_toast', 'Check-in Failed'),
        description: message,
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    },
    { statuses: GENERATION_FAILURE_STATUSES }
  )

  function questionTexts(questions: { id: string; text: string }[]) {
    return Object.fromEntries(questions.map((q) => [q.id, q.text]))
  }

  // Regeneration can reuse an id for a different question in the same check-in.
  function showCheckin(entry: any) {
    const next = questionTexts(entry.questions ?? [])
    if (
      entry.id !== checkin.value?.id ||
      checkin.value?.questions?.some((q: any) => next[q.id] !== q.text)
    ) {
      answers.value = {}
      localQuestions.value = []
    }
    checkin.value = entry
  }

  /** What a background refresh must not undo: answers that are not saved yet, and removals. */
  function takeEdits() {
    const shown = localQuestions.value
    const chosen = shown.filter((q) => answers.value[q.id] !== (q.answer || undefined))
    const edits = chosen.map((q) => ({ id: q.id, text: q.text, answer: answers.value[q.id] }))
    const removed: any[] = shown.length
      ? (checkin.value?.questions ?? []).filter((q: any) => !shown.some(({ id }) => id === q.id))
      : []
    // Regeneration can reuse an id for another question
    const isSame = (a: any) => (b: any) => a.id === b.id && a.text === b.text
    return {
      withoutRemoved: (questions: any[]) => questions.filter((q) => !removed.some(isSame(q))),
      withEdits: (questions: any[]) => ({
        ...storedAnswers(questions),
        ...storedAnswers(edits.filter((edit) => questions.some(isSame(edit))))
      })
    }
  }

  async function fetchToday(silent = false, taskCompleted = false) {
    if (import.meta.server) return
    const version = silent ? editorVersion : ++editorVersion
    try {
      const requestedEntry = checkin.value
      if (!silent) {
        loading.value = true
        error.value = null
      }
      const data = (await ($fetch as any)('/api/checkin/today')) as any
      if (version !== editorVersion) return
      // A background refresh must not replace another entry the athlete has opened
      if (silent && requestedEntry !== checkin.value) return
      if (silent && checkin.value?.id && data?.id !== checkin.value.id) return data
      error.value = null
      loadFailed.value = false
      if (data) {
        // The queue returns PENDING before the worker touches the previous completed row.
        if (regenerating.value && data.id === regenerating.value.id) {
          // With a new timestamp the run has ended, also when it failed and left the old questions.
          const stale =
            data.status === 'COMPLETED' &&
            data.updatedAt === regenerating.value.updatedAt &&
            !taskCompleted &&
            Date.now() - regenerating.value.startedAt < MAX_WAIT_MS
          if (stale || data.status === 'PROCESSING' || data.status === 'PENDING') {
            if (!silent) {
              showCheckin({ ...data, status: 'PENDING', questions: [] })
              resumePoll()
            }
            return
          }
          regenerating.value = null
        }
        const edits = takeEdits()
        showCheckin(data)

        // Populate questions if available (stale-while-revalidate)
        const stored = data.questions ?? []
        if (stored.length > 0 || data.status === 'COMPLETED') {
          localQuestions.value = silent ? edits.withoutRemoved(stored) : stored
        }

        // Opening it again drops the choices that were never saved
        answers.value = silent ? edits.withEdits(localQuestions.value) : storedAnswers(stored)

        // Keep what the athlete is typing while a silent refresh runs
        if (!silent || userNotes.value === loadedNotes.value) loadNotes(data.userNotes)
      } else if (!silent) {
        // Generate if not found
        await generate(false)
      }
      return data
    } catch (e: any) {
      if (!silent && version === editorVersion) {
        error.value = e.message
        loadFailed.value = true
      }
    } finally {
      if (!silent && version === editorVersion) loading.value = false
    }
  }

  async function fetchHistory() {
    try {
      recentCheckins.value =
        ((await ($fetch as any)('/api/checkin/history', {
          query: { limit: 14 }
        })) as any[]) || []
    } catch (error) {
      recentCheckins.value = []
    }
  }

  async function generate(force: boolean = false) {
    const version = ++editorVersion
    try {
      loading.value = true
      error.value = null
      const data = (await ($fetch as any)('/api/checkin/generate', {
        method: 'POST',
        body: { force }
      })) as any
      refreshRuns()
      const isRegenerating = force && data.id && data.status === 'PENDING'
      // Also with another entry open: today's keeps its old questions until the job has started
      if (isRegenerating) {
        regenerating.value = {
          id: data.id,
          updatedAt: data.updatedAt,
          startedAt: Date.now()
        }
      }
      if (version !== editorVersion) return
      loadFailed.value = false
      if (isRegenerating) {
        showCheckin({ ...data, questions: [] })
        localQuestions.value = []
        answers.value = {}
      } else {
        showCheckin(data)
        if (data.status === 'COMPLETED') localQuestions.value = data.questions || []
      }
      loadNotes(data.userNotes)
    } catch (e: any) {
      if (version !== editorVersion) return
      loadFailed.value = !force
      const statusCode = e?.statusCode ?? e?.status
      if (statusCode === 429) {
        error.value = tr(
          'daily_checkin_quota_error',
          'You have reached your Daily Coach Check-In quota for your current plan. Try again after your quota resets, or upgrade for more check-ins.'
        )
        await showQuotaPaywall({
          operation: 'daily_checkin',
          title: tr('daily_checkin_quota_title', 'Usage Quota Reached'),
          featureTitle: tr('daily_checkin_title', 'Daily Coach Check-In'),
          reason: 'quota_exceeded'
        })
      } else {
        error.value = serverError(e) || tr('daily_checkin_failed_toast', 'Check-in failed')
      }
    } finally {
      if (version === editorVersion) loading.value = false
    }
  }

  /** What the athlete has entered, to tell whether it changed while it was being saved. */
  const draftState = () =>
    JSON.stringify([localQuestions.value.map((q) => [q.id, answers.value[q.id]]), userNotes.value])

  async function submit() {
    if (!checkin.value) return
    const checkinId = checkin.value.id
    const version = editorVersion
    const draft = draftState()
    const sentNotes = userNotes.value
    let saved: any
    try {
      submitting.value = true
      // Only send answers for remaining questions
      const filteredAnswers: Record<string, string> = {}
      localQuestions.value.forEach((q) => {
        const answer = answers.value[q.id]
        if (answer && answer !== q.answer) {
          filteredAnswers[q.id] = answer
        }
      })

      const notes = userNotes.value === loadedNotes.value ? {} : { userNotes: userNotes.value }
      // Answering keeps every stored question, so a removal saves the reduced list instead
      if (localQuestions.value.length < (checkin.value.questions?.length ?? 0)) {
        saved = await ($fetch as any)(`/api/checkin/${checkinId}`, {
          method: 'PATCH',
          body: {
            expectedQuestions: checkin.value.questions,
            questions: localQuestions.value.map((q) => ({
              id: q.id,
              text: q.text,
              reasoning: q.reasoning ?? undefined,
              answer: filteredAnswers[q.id] ?? q.answer ?? null
            })),
            ...notes
          }
        })
      } else {
        saved = await ($fetch as any)('/api/checkin/answer', {
          method: 'POST',
          body: {
            checkinId,
            answers: filteredAnswers,
            questionTexts: questionTexts(localQuestions.value),
            ...notes
          }
        })
      }
      await useCheckinStore().fetchToday()
      await fetchHistory()
      trackDailyCheckinComplete()
      if (version !== editorVersion) return
      if (draftState() === draft) emit('update:open', false)
      else {
        // The next save compares with what is stored now, and is refused otherwise
        loadedNotes.value = sentNotes
        if (saved?.questions) {
          checkin.value = { ...checkin.value, ...saved }
          const stored = new Map(saved.questions.map((q: any) => [q.id, q.answer]))
          localQuestions.value = localQuestions.value.map((q) => ({
            ...q,
            answer: stored.get(q.id)
          }))
        }
      }
      // Maybe toast success?
    } catch (e: any) {
      const current = e.data?.data
      if ((e.statusCode ?? e.status) === 409 && Array.isArray(current?.questions)) {
        if (version !== editorVersion) return
        const draft = userNotes.value
        const edits = takeEdits()
        loadCheckinIntoEditor({ ...checkin.value, ...current })
        localQuestions.value = edits.withoutRemoved(localQuestions.value)
        answers.value = edits.withEdits(localQuestions.value)
        userNotes.value = draft
        toast.add({ title: t.value('daily_checkin_questions_changed'), color: 'warning' })
        return
      }
      toast.add({
        title: tr('daily_checkin_save_failed_toast', 'Unable to save check-in'),
        description: serverError(e) || tCommon.value('please_try_again'),
        color: 'error'
      })
    } finally {
      submitting.value = false
    }
  }

  watch(
    () => props.open,
    (isOpen, wasOpen) => {
      if (isOpen) {
        trackDailyCheckinStart()
        fetchToday()
        fetchHistory()
      } else if (wasOpen) {
        pausePoll()
        stopMessages()
      }
    },
    { immediate: true }
  )

  function summarizeCheckin(entry: any) {
    const questions = entry?.questions || []
    return questions
      .filter((question: any) => question.answer)
      .map((question: any) => `${question.text}: ${question.answer}`)
  }

  function loadCheckinIntoEditor(entry: any) {
    editorVersion++
    loading.value = false
    error.value = null
    checkin.value = entry
    localQuestions.value = entry.questions || []
    loadNotes(entry.userNotes)
    answers.value = storedAnswers(entry.questions || [])
  }

  function storedAnswers(questions: { id: string; answer?: string | null }[]) {
    return Object.fromEntries(questions.flatMap((q) => (q.answer ? [[q.id, q.answer]] : [])))
  }

  async function deleteCheckin() {
    if (!checkin.value?.id) return
    const prompt = entryDate.value
      ? t.value('daily_checkin_delete_dated', { date: entryDate.value })
      : tr('daily_checkin_delete_confirm', 'Delete this daily check-in?')
    if (!window.confirm(prompt)) return

    deleting.value = true
    const deletedId = checkin.value.id
    try {
      await ($fetch as any)(`/api/checkin/${deletedId}`, {
        method: 'DELETE'
      })
      if (checkin.value?.id === deletedId) {
        checkin.value = null
        localQuestions.value = []
        answers.value = {}
        loadNotes('')
      }
      await Promise.all([useCheckinStore().fetchToday(), fetchHistory()])
      toast.add({
        title: tr('daily_checkin_deleted_toast', 'Daily check-in deleted'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: tr('daily_checkin_delete_failed_toast', 'Unable to delete check-in'),
        description: serverError(error) || tCommon.value('please_try_again'),
        color: 'error'
      })
    } finally {
      deleting.value = false
    }
  }
</script>
