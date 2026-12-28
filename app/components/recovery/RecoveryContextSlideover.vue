<template>
  <USlideover
    v-model:open="isOpen"
    :title="title"
    :description="subtitle"
    side="right"
    :ui="{ content: 'sm:max-w-2xl' }"
    :dismissible="!busy"
    :close="!busy"
  >
    <template #body>
      <!-- Closes when the request is done, so nothing is typed or opened meanwhile. -->
      <fieldset :disabled="busy" class="min-w-0 space-y-5">
        <div
          v-if="selectedItem && (selectedItem.origin || selectedItem.severity || !isCheckin)"
          class="space-y-3"
        >
          <div
            v-if="selectedItem.origin || selectedItem.severity"
            class="flex flex-wrap items-center gap-2"
          >
            <UBadge v-if="selectedItem.origin" :color="badgeColor" variant="subtle">{{
              selectedItem.origin
            }}</UBadge>
            <UBadge v-if="selectedItem.severity" color="warning" variant="subtle">
              {{ t('recovery_context_severity', { value: selectedItem.severity }) }}
            </UBadge>
          </div>
          <p v-if="selectedItem.description || !isCheckin" class="text-sm text-toned">
            {{ selectedItem.description || t('recovery_context_no_details') }}
          </p>
        </div>

        <UAlert
          v-if="isImported"
          color="neutral"
          variant="soft"
          icon="i-ph-download-simple-bold"
          :title="t('recovery_context_imported_title')"
          :description="t('recovery_context_imported_description')"
        />

        <template v-else-if="isJourneyEvent || createMode">
          <div class="space-y-6">
            <div>
              <label class="mb-2 block text-xs font-medium text-muted">
                {{ t('recovery_context_what_happened') }}
              </label>
              <div class="grid grid-cols-2 gap-2 sm:gap-3">
                <button
                  v-for="option in journeyEventOptions"
                  :key="option.id"
                  type="button"
                  :aria-pressed="isJourneyOptionActive(option)"
                  :class="[
                    'rounded-xl border p-3 text-left transition sm:p-4',
                    isJourneyOptionActive(option)
                      ? 'border-primary bg-primary/10'
                      : 'border-default bg-default hover:border-primary/25 hover:bg-muted'
                  ]"
                  @click="
                    () => {
                      void selectJourneyOption(option)
                    }
                  "
                >
                  <div class="flex items-center gap-2 sm:items-start sm:gap-3">
                    <div
                      :class="[
                        'flex size-8 sm:mt-0.5 sm:size-10 shrink-0 items-center justify-center rounded-xl',
                        isJourneyOptionActive(option)
                          ? 'bg-primary/10 text-primary'
                          : 'bg-elevated text-toned'
                      ]"
                    >
                      <UIcon :name="option.icon" class="size-4.5" />
                    </div>
                    <div class="min-w-0">
                      <p class="text-sm font-semibold text-highlighted">
                        {{ option.title }}
                      </p>
                      <p class="mt-1 text-xs leading-relaxed text-muted max-sm:hidden">
                        {{ option.subtitle }}
                      </p>
                    </div>
                  </div>
                </button>
              </div>
            </div>

            <div>
              <label class="mb-2 block text-xs font-medium text-muted">
                {{ t('recovery_context_how_much') }}
              </label>
              <div class="grid gap-3 sm:grid-cols-3">
                <button
                  v-for="level in severityOptions"
                  :key="level.id"
                  type="button"
                  :aria-pressed="selectedSeverityId === level.id"
                  :class="[
                    'rounded-xl border px-4 py-4 text-left transition',
                    selectedSeverityId === level.id
                      ? 'border-primary bg-primary/10'
                      : 'border-default bg-default hover:border-primary/25 hover:bg-muted'
                  ]"
                  @click="
                    () => {
                      journeyForm.severity = level.value
                    }
                  "
                >
                  <div class="flex items-center justify-between gap-2">
                    <div class="flex items-center gap-2">
                      <div
                        :class="[
                          'flex size-8 items-center justify-center rounded-lg',
                          selectedSeverityId === level.id
                            ? 'bg-primary/10 text-primary'
                            : 'bg-elevated text-muted'
                        ]"
                      >
                        <UIcon :name="level.icon" class="size-4" />
                      </div>
                      <p class="text-sm font-semibold text-highlighted">
                        {{ level.label }}
                      </p>
                    </div>
                    <span class="text-xs font-semibold text-muted">{{ level.value }}/10</span>
                  </div>
                  <p class="mt-2 text-xs leading-relaxed text-muted">
                    {{ level.description }}
                  </p>
                </button>
              </div>
            </div>

            <div>
              <label class="mb-2 block text-xs font-medium text-muted">
                {{ t('recovery_context_when') }}
              </label>
              <UTabs
                :model-value="selectedTimePreset"
                :items="timePresets.map(({ id, label }) => ({ label, value: id }))"
                :content="false"
                size="sm"
                class="mb-3 w-full sm:w-auto"
                @update:model-value="applyTimePreset($event as typeof selectedTimePreset)"
              />
              <UInput
                v-model="journeyForm.timestamp"
                :aria-label="t('recovery_context_when')"
                type="datetime-local"
                class="w-full"
              />
            </div>

            <div>
              <label class="mb-2 block text-xs font-medium text-muted">
                {{ t('recovery_context_tell_more') }}
              </label>
              <UTextarea
                v-model="journeyForm.description"
                :aria-label="t('recovery_context_tell_more')"
                :rows="6"
                class="w-full"
                :placeholder="t('recovery_context_description_placeholder')"
              />
              <p class="mt-2 text-xs leading-relaxed text-muted">
                {{ t('recovery_context_description_examples') }}
              </p>
            </div>
          </div>
        </template>

        <template v-else-if="isCheckin">
          <div class="space-y-5">
            <div v-for="question in checkinForm.questions" :key="question.id">
              <p class="text-sm font-medium text-highlighted">{{ question.text }}</p>
              <div class="mt-2">
                <URadioGroup
                  v-model="question.answer"
                  :aria-label="question.text"
                  :items="[
                    { label: t('recovery_context_answer_yes'), value: 'YES' },
                    { label: t('recovery_context_answer_no'), value: 'NO' }
                  ]"
                  orientation="horizontal"
                />
              </div>
            </div>
            <div>
              <label class="mb-1 block text-xs font-medium text-muted">
                {{ t('recovery_context_notes') }}
              </label>
              <UTextarea
                v-model="checkinForm.userNotes"
                :aria-label="t('recovery_context_notes')"
                :rows="5"
                class="w-full"
                :placeholder="t('recovery_context_notes_placeholder')"
              />
            </div>
          </div>
        </template>
      </fieldset>
    </template>
    <template #footer>
      <UButton
        v-if="canDelete"
        color="error"
        variant="ghost"
        icon="i-ph-trash-bold"
        class="me-auto"
        :loading="deleting"
        :disabled="busy"
        @click="
          () => {
            void handleDelete()
          }
        "
      >
        {{ t('recovery_context_delete') }}
      </UButton>
      <UButton v-if="!canSave" color="neutral" variant="outline" to="/fitness">
        {{ t('recovery_context_open_fitness') }}
      </UButton>
      <template v-if="canSave">
        <UButton
          color="neutral"
          variant="outline"
          :disabled="busy"
          @click="
            () => {
              isOpen = false
            }
          "
          >{{ $t({ key: 'common_cancel', ns: 'common' }) }}</UButton
        >
        <UButton
          color="primary"
          :loading="saving"
          :disabled="busy"
          @click="
            () => {
              void handleSave()
            }
          "
        >
          {{ createMode ? t('recovery_context_log_event') : t('recovery_context_save_changes') }}
        </UButton>
      </template>
    </template>
  </USlideover>
</template>

<script setup lang="ts">
  import { isKnownClockZone, parseLocalClockTime } from '#shared/clock-time'
  import { useTranslate } from '@tolgee/vue'

  import type { RecoveryContextItem } from '~/types/recovery-context'
  import type { JourneyEventCategory, JourneyEventType } from '~/types/nutrition'

  const { errorText } = useServerMessage()

  const props = defineProps<{
    open: boolean
    item: RecoveryContextItem | null
    createMode?: boolean
    createDate?: string | null
  }>()

  const emit = defineEmits<{
    'update:open': [value: boolean]
    saved: []
    deleted: []
  }>()

  const toast = useToast()
  const { t } = useTranslate('dashboard')
  const { t: tNutrition } = useTranslate('nutrition')
  const { timezone: profileZone } = useFormat()
  const timezone = computed(() => (isKnownClockZone(profileZone.value) ? profileZone.value : 'UTC'))
  const { formatDateUTC, formatUserDate, getUserDateFromLocal, getUserLocalDate } =
    useFormat(timezone)
  const { formatLocalizedDate } = useLocalizedDate()
  const saving = ref(false)
  const deleting = ref(false)
  /** The slideover stays open while it saves, so an answer that never comes must not trap anyone. */
  const SAVE_TIMEOUT_MS = 60_000
  const busy = computed(() => saving.value || deleting.value)
  const selectedTimePreset = ref<'now' | 'earlier-today' | 'yesterday' | 'custom'>('now')

  const isOpen = computed({
    get: () => props.open,
    set: (value) => emit('update:open', value)
  })

  const selectedItem = computed(() => props.item)
  const createMode = computed(() => props.createMode === true)
  const isImported = computed(() => selectedItem.value?.sourceType === 'imported')
  const isJourneyEvent = computed(() => selectedItem.value?.kind === 'journey_event')
  const isCheckin = computed(() => selectedItem.value?.kind === 'daily_checkin')
  const canSave = computed(() => createMode.value || !!selectedItem.value?.editable)
  const canDelete = computed(() => !!selectedItem.value?.deletable && !createMode.value)

  const title = computed(() => {
    if (createMode.value) return t.value('recovery_context_log_title')
    return selectedItem.value?.label || t.value('recovery_context_label')
  })

  const subtitle = computed(() => {
    if (createMode.value) return t.value('recovery_context_log_subtitle')
    if (!selectedItem.value) return t.value('recovery_context_review_subtitle')
    const date = { month: 'short', day: 'numeric', year: 'numeric' } as const
    // Only a logged event has a time; the others belong to a calendar day.
    const when =
      selectedItem.value.kind !== 'journey_event'
        ? formatLocalizedDate(selectedItem.value.startAt, { ...date, timeZone: 'UTC' })
        : formatLocalizedDate(selectedItem.value.startAt, {
            ...date,
            hour: 'numeric',
            minute: '2-digit',
            timeZone: timezone.value
          })
    return [selectedItem.value.origin, when].filter(Boolean).join(' • ')
  })

  const badgeColor = computed(() => {
    if (selectedItem.value?.sourceType === 'imported') return 'info'
    if (selectedItem.value?.sourceType === 'manual_event') return 'warning'
    return 'success'
  })

  type JourneyEventOption = {
    id: string
    title: string
    subtitle: string
    icon: string
    category: JourneyEventCategory
    eventType: JourneyEventType
  }

  const journeyEventOptions = computed<JourneyEventOption[]>(() => [
    {
      id: 'illness',
      title: t.value('recovery_context_option_illness_title'),
      subtitle: t.value('recovery_context_option_illness_subtitle'),
      icon: 'i-ph-thermometer-bold',
      category: 'FATIGUE',
      eventType: 'WELLNESS_CHECK'
    },
    {
      id: 'injury',
      title: t.value('recovery_context_option_injury_title'),
      subtitle: t.value('recovery_context_option_injury_subtitle'),
      icon: 'i-ph-bandaids-bold',
      category: 'MUSCLE_PAIN',
      eventType: 'WELLNESS_CHECK'
    },
    {
      id: 'soreness',
      title: t.value('recovery_context_option_soreness_title'),
      subtitle: t.value('recovery_context_option_soreness_subtitle'),
      icon: 'i-ph-pulse-bold',
      category: 'MUSCLE_PAIN',
      eventType: 'SYMPTOM'
    },
    {
      id: 'fatigue',
      title: t.value('recovery_context_option_fatigue_title'),
      subtitle: t.value('recovery_context_option_fatigue_subtitle'),
      icon: 'i-ph-battery-warning-bold',
      category: 'FATIGUE',
      eventType: 'SYMPTOM'
    },
    {
      id: 'sleep',
      title: t.value('recovery_context_option_sleep_title'),
      subtitle: t.value('recovery_context_option_sleep_subtitle'),
      icon: 'i-ph-moon-stars-bold',
      category: 'SLEEP',
      eventType: 'WELLNESS_CHECK'
    },
    {
      id: 'mood',
      title: t.value('recovery_context_option_mood_title'),
      subtitle: t.value('recovery_context_option_mood_subtitle'),
      icon: 'i-ph-cloud-lightning-bold',
      category: 'MOOD',
      eventType: 'WELLNESS_CHECK'
    },
    {
      id: 'gi',
      title: t.value('recovery_context_option_gi_title'),
      subtitle: t.value('recovery_context_option_gi_subtitle'),
      icon: 'i-ph-terminal-window-bold',
      category: 'GI_DISTRESS',
      eventType: 'SYMPTOM'
    },
    {
      id: 'cramping',
      title: t.value('recovery_context_option_cramping_title'),
      subtitle: t.value('recovery_context_option_cramping_subtitle'),
      icon: 'i-ph-bandaids-bold',
      category: 'CRAMPING',
      eventType: 'SYMPTOM'
    },
    {
      id: 'dizziness',
      title: t.value('recovery_context_option_dizziness_title'),
      subtitle: t.value('recovery_context_option_dizziness_subtitle'),
      icon: 'i-ph-planet-bold',
      category: 'DIZZINESS',
      eventType: 'SYMPTOM'
    },
    {
      id: 'hunger',
      title: t.value('recovery_context_option_hunger_title'),
      subtitle: t.value('recovery_context_option_hunger_subtitle'),
      icon: 'i-ph-fork-knife-bold',
      category: 'HUNGER',
      eventType: 'SYMPTOM'
    },
    {
      id: 'note',
      title: t.value('recovery_context_option_note_title'),
      subtitle: t.value('recovery_context_option_note_subtitle'),
      icon: 'i-ph-notebook-bold',
      category: 'FATIGUE',
      eventType: 'RECOVERY_NOTE'
    }
  ])

  const severityOptions = computed(() => [
    {
      id: 'mild',
      label: t.value('recovery_context_level_mild'),
      value: 3,
      icon: 'i-ph-leaf-bold',
      description: t.value('recovery_context_level_mild_description')
    },
    {
      id: 'moderate',
      label: t.value('recovery_context_level_moderate'),
      value: 6,
      icon: 'i-ph-gauge-bold',
      description: t.value('recovery_context_level_moderate_description')
    },
    {
      id: 'severe',
      label: t.value('recovery_context_level_severe'),
      value: 9,
      icon: 'i-ph-warning-bold',
      description: t.value('recovery_context_level_severe_description')
    }
  ])

  const timePresets = computed(() => [
    { id: 'now' as const, label: t.value('recovery_context_time_now') },
    { id: 'earlier-today' as const, label: t.value('recovery_context_time_earlier_today') },
    { id: 'yesterday' as const, label: t.value('recovery_context_time_yesterday') },
    { id: 'custom' as const, label: t.value('recovery_context_time_custom') }
  ])

  const journeyForm = reactive({
    category: 'FATIGUE' as JourneyEventCategory,
    eventType: 'SYMPTOM' as JourneyEventType,
    severity: 5,
    timestamp: '',
    description: ''
  })

  const checkinForm = reactive({
    questions: [] as Array<{ id: string; text: string; answer?: string }>,
    userNotes: ''
  })

  // As opened: only what differs from it is saved, so that newer answers elsewhere stay
  let openedCheckin = { answers: {} as Record<string, string | undefined>, notes: '' }

  function loadCheckin(
    questions: Array<{ id: string; text: string; answer?: string | null }>,
    notes: string
  ) {
    checkinForm.questions = questions.map((question) => ({
      ...question,
      answer: question.answer || undefined
    }))
    checkinForm.userNotes = notes
    openedCheckin = {
      answers: Object.fromEntries(checkinForm.questions.map((q) => [q.id, q.answer])),
      notes
    }
  }

  function changedAnswers() {
    return Object.fromEntries(
      checkinForm.questions
        .filter((q) => q.answer && q.answer !== openedCheckin.answers[q.id])
        .map((q) => [q.id, q.answer!])
    )
  }

  /** Shows the questions as they are stored now, without losing what was entered. */
  function reloadQuestions(stored: Array<{ id: string; text: string; answer?: string | null }>) {
    const edits = changedAnswers()
    const texts = new Map(checkinForm.questions.map((q) => [q.id, q.text]))
    const { notes } = openedCheckin
    loadCheckin(stored, checkinForm.userNotes)
    openedCheckin.notes = notes
    for (const question of checkinForm.questions) {
      const edit = edits[question.id]
      if (edit && texts.get(question.id) === question.text) question.answer = edit
    }
  }

  // The time field shows and takes the athlete's wall clock
  function toLocalDateTimeValue(value?: string | Date | null): string {
    const date = value ? new Date(value) : new Date()
    return formatUserDate(
      isNaN(date.getTime()) ? new Date() : date,
      timezone.value,
      "yyyy-MM-dd'T'HH:mm"
    )
  }

  // A wall clock time can stand for two instants, so an untouched field keeps the one it had
  let openedTime = { value: '', instant: '' }

  function timestampToSave() {
    if (journeyForm.timestamp === openedTime.value) return openedTime.instant
    const instant = parseLocalClockTime(journeyForm.timestamp, timezone.value)
    return isNaN(instant.getTime()) ? null : instant.toISOString()
  }

  function setTimestamp(value: string | Date) {
    journeyForm.timestamp = toLocalDateTimeValue(value)
    openedTime = { value: journeyForm.timestamp, instant: new Date(value).toISOString() }
  }

  function initForm() {
    if (createMode.value) {
      journeyForm.category = 'FATIGUE'
      journeyForm.eventType = 'SYMPTOM'
      journeyForm.severity = 6
      setTimestamp(props.createDate || new Date())
      journeyForm.description = ''
      selectedTimePreset.value = props.createDate ? 'custom' : 'now'
    } else if (props.item?.kind === 'journey_event') {
      journeyForm.category = (props.item.category || 'FATIGUE') as JourneyEventCategory
      journeyForm.eventType = (String(props.item.metadata?.eventType || 'SYMPTOM') ||
        'SYMPTOM') as JourneyEventType
      journeyForm.severity = props.item.severity || 5
      setTimestamp(props.item.startAt)
      // Without a text of the athlete, some pages show the origin in its place.
      journeyForm.description =
        props.item.description === props.item.origin ? '' : props.item.description || ''
      selectedTimePreset.value = 'custom'
    } else if (props.item?.kind === 'daily_checkin') {
      loadCheckin(props.item.rawAnswerSummary || [], props.item.userNotes || '')
    }
  }

  watch(
    () => [props.open, props.item, props.createDate],
    ([open]) => {
      if (open) {
        initForm()
      }
    },
    { immediate: true }
  )

  const selectedJourneyOption = computed(() => findJourneyOption())

  const selectedSeverityId = computed(() => {
    if (journeyForm.severity <= 4) return 'mild'
    if (journeyForm.severity <= 7) return 'moderate'
    return 'severe'
  })

  function findJourneyOption() {
    const exactMatch = journeyEventOptions.value.find(
      (option) =>
        option.category === journeyForm.category && option.eventType === journeyForm.eventType
    )

    if (exactMatch) return exactMatch

    return (
      journeyEventOptions.value.find((option) => option.category === journeyForm.category) || null
    )
  }

  function isJourneyOptionActive(option: JourneyEventOption) {
    return selectedJourneyOption.value?.id === option.id
  }

  function selectJourneyOption(option: JourneyEventOption) {
    journeyForm.category = option.category
    journeyForm.eventType = option.eventType
  }

  function applyTimePreset(presetId: 'now' | 'earlier-today' | 'yesterday' | 'custom') {
    selectedTimePreset.value = presetId

    if (presetId === 'custom') return

    const day = getUserLocalDate()
    let nextDate = new Date()

    if (presetId === 'earlier-today') {
      const today = formatDateUTC(day, 'yyyy-MM-dd')
      const morning = getUserDateFromLocal(today, '08:00')
      // Before 8 o'clock it is halfway between midnight and now
      nextDate =
        morning < nextDate
          ? morning
          : new Date((getUserDateFromLocal(today, '00:00').getTime() + nextDate.getTime()) / 2)
    } else if (presetId === 'yesterday') {
      day.setUTCDate(day.getUTCDate() - 1)
      nextDate = getUserDateFromLocal(formatDateUTC(day, 'yyyy-MM-dd'), '09:00')
    }

    setTimestamp(nextDate)
  }

  async function handleSave() {
    saving.value = true

    try {
      const needsTime = createMode.value || isJourneyEvent.value
      const timestamp = needsTime ? timestampToSave() : null
      if (needsTime && !timestamp) {
        toast.add({
          title: journeyForm.timestamp
            ? tNutrition.value('invalid_local_time')
            : t.value('recovery_context_invalid_time_title'),
          description: journeyForm.timestamp
            ? undefined
            : t.value('recovery_context_invalid_time_description'),
          color: 'error'
        })
        return
      }

      if (createMode.value) {
        await $fetch<any, string & {}>('/api/recovery-context/journey', {
          method: 'POST',
          timeout: SAVE_TIMEOUT_MS,
          body: {
            timestamp,
            eventType: journeyForm.eventType,
            category: journeyForm.category,
            severity: Number(journeyForm.severity),
            description: journeyForm.description || undefined
          }
        })
      } else if (isJourneyEvent.value && selectedItem.value) {
        await $fetch<any, string & {}>(
          `/api/recovery-context/journey/${selectedItem.value.sourceRecordId}`,
          {
            method: 'PATCH',
            timeout: SAVE_TIMEOUT_MS,
            body: {
              timestamp,
              eventType: journeyForm.eventType,
              category: journeyForm.category,
              severity: Number(journeyForm.severity),
              description: journeyForm.description || null
            }
          }
        )
      } else if (isCheckin.value && selectedItem.value) {
        await $fetch<any, string & {}>('/api/checkin/answer', {
          method: 'POST',
          timeout: SAVE_TIMEOUT_MS,
          body: {
            checkinId: selectedItem.value.sourceRecordId,
            answers: changedAnswers(),
            questionTexts: Object.fromEntries(checkinForm.questions.map((q) => [q.id, q.text])),
            ...(checkinForm.userNotes === openedCheckin.notes
              ? {}
              : { userNotes: checkinForm.userNotes })
          }
        })
      }

      toast.add({
        title: createMode.value
          ? t.value('recovery_context_toast_logged')
          : t.value('recovery_context_toast_updated'),
        color: 'success'
      })
      emit('saved')
      isOpen.value = false
    } catch (error: any) {
      const stored = error.data?.data?.questions
      if ((error.statusCode ?? error.status) === 409 && Array.isArray(stored)) {
        reloadQuestions(stored)
        toast.add({ title: t.value('daily_checkin_questions_changed'), color: 'warning' })
        return
      }
      toast.add({
        title: t.value('recovery_context_toast_save_failed'),
        description: errorText(error) || t.value('recovery_context_try_again'),
        color: 'error'
      })
    } finally {
      saving.value = false
    }
  }

  async function handleDelete() {
    if (!selectedItem.value) return
    if (!window.confirm(t.value('recovery_context_delete_confirm'))) return

    deleting.value = true

    try {
      if (selectedItem.value.kind === 'journey_event') {
        await $fetch<any, string & {}>(
          `/api/recovery-context/journey/${selectedItem.value.sourceRecordId}`,
          {
            method: 'DELETE',
            timeout: SAVE_TIMEOUT_MS
          }
        )
      } else if (selectedItem.value.kind === 'daily_checkin') {
        await $fetch<any, string & {}>(`/api/checkin/${selectedItem.value.sourceRecordId}`, {
          method: 'DELETE',
          timeout: SAVE_TIMEOUT_MS
        })
      }

      toast.add({
        title: t.value('recovery_context_toast_deleted'),
        color: 'success'
      })
      emit('deleted')
      isOpen.value = false
    } catch (error: any) {
      toast.add({
        title: t.value('recovery_context_toast_delete_failed'),
        description: errorText(error) || t.value('recovery_context_try_again'),
        color: 'error'
      })
    } finally {
      deleting.value = false
    }
  }
</script>
