<template>
  <USlideover v-model:open="isOpen" :title="title" side="right" :ui="{ content: 'sm:max-w-2xl' }">
    <template #content>
      <div class="flex h-full flex-col bg-default">
        <div class="border-b border-default bg-muted px-5 py-5">
          <div class="flex items-start justify-between gap-4">
            <div class="max-w-xl">
              <div class="flex items-center gap-2">
                <UIcon name="i-ph-handshake-bold" class="size-5 shrink-0 text-muted" />
                <p class="text-xs font-medium text-muted">
                  {{ t('recovery_context_label') }}
                </p>
              </div>
              <h2 class="text-lg font-semibold text-highlighted mt-3">
                {{ title }}
              </h2>
              <p class="mt-1 text-sm leading-relaxed text-toned">
                {{ subtitle }}
              </p>
            </div>
            <UButton
              :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
              color="neutral"
              variant="ghost"
              icon="i-ph-x-bold"
              square
              @click="
                () => {
                  isOpen = false
                }
              "
            />
          </div>
        </div>

        <div class="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          <div v-if="selectedItem" class="rounded-xl border border-default bg-default px-4 py-4">
            <div class="flex flex-wrap items-center gap-2">
              <UBadge v-if="selectedItem.origin" :color="badgeColor" variant="subtle">{{
                selectedItem.origin
              }}</UBadge>
              <UBadge v-if="selectedItem.severity" color="warning" variant="subtle">
                {{ t('recovery_context_severity', { value: selectedItem.severity }) }}
              </UBadge>
            </div>
            <p class="mt-3 text-sm text-toned">
              {{ selectedItem.description || t('recovery_context_no_details') }}
            </p>
          </div>

          <div v-if="isImported">
            <div
              class="rounded-xl border border-default bg-elevated px-4 py-4 text-sm text-default"
            >
              <div class="flex items-start gap-3">
                <div
                  class="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-default text-info"
                >
                  <UIcon name="i-ph-download-simple-bold" class="size-4" />
                </div>
                <div>
                  <p class="font-medium">{{ t('recovery_context_imported_title') }}</p>
                  <p class="mt-1 leading-relaxed text-default">
                    {{ t('recovery_context_imported_description') }}
                  </p>
                </div>
              </div>
            </div>
          </div>

          <template v-else-if="isJourneyEvent || createMode">
            <div class="space-y-6">
              <div class="rounded-xl border border-dashed border-default bg-muted px-4 py-4">
                <p class="text-sm leading-relaxed text-default">
                  {{ t('recovery_context_log_prompt') }}
                </p>
              </div>

              <div>
                <label class="mb-2 block text-xs font-medium text-muted">
                  {{ t('recovery_context_what_happened') }}
                </label>
                <div class="grid gap-3 sm:grid-cols-2">
                  <button
                    v-for="option in journeyEventOptions"
                    :key="option.id"
                    type="button"
                    :aria-pressed="isJourneyOptionActive(option)"
                    :class="[
                      'rounded-xl border px-4 py-4 text-left transition',
                      isJourneyOptionActive(option)
                        ? 'border-primary bg-primary/10 shadow-sm'
                        : 'border-default bg-default shadow-sm hover:border-primary/25 hover:bg-muted'
                    ]"
                    @click="
                      () => {
                        void selectJourneyOption(option)
                      }
                    "
                  >
                    <div class="flex items-start gap-3">
                      <div
                        :class="[
                          'mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl',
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
                        <p class="mt-1 text-xs leading-relaxed text-muted">
                          {{ option.subtitle }}
                        </p>
                      </div>
                    </div>
                  </button>
                </div>
              </div>

              <div class="flex flex-wrap items-center gap-2">
                <UBadge color="neutral" variant="subtle" class="font-medium">
                  {{ eventTypeBadgeLabel }}
                </UBadge>
                <UBadge
                  v-if="selectedJourneyOption"
                  color="primary"
                  variant="subtle"
                  class="font-medium"
                >
                  {{ selectedJourneyOption.title }}
                </UBadge>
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
                        ? 'border-primary bg-primary/10 shadow-sm'
                        : 'border-default bg-default shadow-sm hover:border-primary/25 hover:bg-muted'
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
                <div class="mb-3 flex flex-wrap gap-2">
                  <UButton
                    v-for="preset in timePresets"
                    :key="preset.id"
                    color="neutral"
                    :variant="selectedTimePreset === preset.id ? 'solid' : 'outline'"
                    :aria-pressed="selectedTimePreset === preset.id"
                    size="xs"
                    @click="
                      () => {
                        void applyTimePreset(preset.id)
                      }
                    "
                  >
                    {{ preset.label }}
                  </UButton>
                </div>
                <UInput
                  v-model="journeyForm.timestamp"
                  :aria-label="t('recovery_context_when')"
                  type="datetime-local"
                  class="w-full"
                />
              </div>

              <div>
                <p class="rounded-xl bg-muted px-3 py-3 text-xs leading-relaxed text-muted">
                  {{ t('recovery_context_severity_help') }}
                </p>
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
            <div class="space-y-3">
              <div
                v-for="question in checkinForm.questions"
                :key="question.id"
                class="rounded-xl border border-default px-4 py-3"
              >
                <p class="text-sm font-medium text-highlighted">{{ question.text }}</p>
                <div class="mt-3">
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
        </div>

        <div class="border-t border-default bg-default px-5 py-4 backdrop-blur">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex gap-2">
              <UButton color="neutral" variant="outline" to="/fitness">
                {{ t('recovery_context_open_fitness') }}
              </UButton>
              <UButton
                v-if="canDelete"
                color="error"
                variant="ghost"
                icon="i-ph-trash-bold"
                :loading="deleting"
                @click="
                  () => {
                    void handleDelete()
                  }
                "
              >
                {{ t('recovery_context_delete') }}
              </UButton>
            </div>

            <div class="flex gap-2">
              <UButton
                color="neutral"
                variant="outline"
                @click="
                  () => {
                    isOpen = false
                  }
                "
                >{{ t('recovery_context_close') }}</UButton
              >
              <UButton
                v-if="canSave"
                color="primary"
                :loading="saving"
                @click="
                  () => {
                    void handleSave()
                  }
                "
              >
                {{
                  createMode ? t('recovery_context_log_event') : t('recovery_context_save_changes')
                }}
              </UButton>
            </div>
          </div>
        </div>
      </div>
    </template>
  </USlideover>
</template>

<script setup lang="ts">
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
  const { getUserLocalDate, timezone } = useFormat()
  const { formatLocalizedDate } = useLocalizedDate()
  const saving = ref(false)
  const deleting = ref(false)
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
    // A daily check-in belongs to a calendar day and has no time of its own.
    const when =
      selectedItem.value.kind === 'daily_checkin'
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

  function toLocalDateTimeValue(value?: string | Date | null): string {
    if (!value) {
      const now = new Date()
      const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
      return local.toISOString().slice(0, 16)
    }
    const date = typeof value === 'string' ? new Date(value) : value
    if (isNaN(date.getTime())) {
      const now = new Date()
      const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
      return local.toISOString().slice(0, 16)
    }
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    return local.toISOString().slice(0, 16)
  }

  function initForm() {
    if (createMode.value) {
      journeyForm.category = 'FATIGUE'
      journeyForm.eventType = 'SYMPTOM'
      journeyForm.severity = 6
      journeyForm.timestamp = toLocalDateTimeValue(props.createDate || new Date())
      journeyForm.description = ''
      selectedTimePreset.value = props.createDate ? 'custom' : 'now'
    } else if (props.item?.kind === 'journey_event') {
      journeyForm.category = (props.item.category || 'FATIGUE') as JourneyEventCategory
      journeyForm.eventType = (String(props.item.metadata?.eventType || 'SYMPTOM') ||
        'SYMPTOM') as JourneyEventType
      journeyForm.severity = props.item.severity || 5
      journeyForm.timestamp = toLocalDateTimeValue(props.item.startAt)
      journeyForm.description = props.item.description || ''
      selectedTimePreset.value = 'custom'
    } else if (props.item?.kind === 'daily_checkin') {
      checkinForm.questions = (props.item.rawAnswerSummary || []).map((question) => ({
        ...question,
        answer: question.answer || undefined
      }))
      checkinForm.userNotes = props.item.userNotes || ''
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

  const eventTypeBadgeLabel = computed(() => {
    if (journeyForm.eventType === 'RECOVERY_NOTE') return t.value('recovery_context_logged_note')
    if (journeyForm.eventType === 'WELLNESS_CHECK')
      return t.value('recovery_context_logged_wellness')
    return t.value('recovery_context_logged_symptom')
  })

  function setLocalDateTime(baseDate: Date, hour: number, minute: number) {
    const date = new Date(baseDate)
    date.setHours(hour, minute, 0, 0)
    return date
  }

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

    const localToday = getUserLocalDate()
    const now = new Date()
    let nextDate = now

    if (presetId === 'earlier-today') {
      nextDate = setLocalDateTime(localToday, 8, 0)
    } else if (presetId === 'yesterday') {
      const yesterday = new Date(localToday)
      yesterday.setUTCDate(yesterday.getUTCDate() - 1)
      nextDate = setLocalDateTime(yesterday, 9, 0)
    }

    journeyForm.timestamp = toLocalDateTimeValue(nextDate)
  }

  async function handleSave() {
    saving.value = true

    try {
      if (createMode.value || isJourneyEvent.value) {
        if (!journeyForm.timestamp || isNaN(new Date(journeyForm.timestamp).getTime())) {
          toast.add({
            title: t.value('recovery_context_invalid_time_title'),
            description: t.value('recovery_context_invalid_time_description'),
            color: 'error'
          })
          saving.value = false
          return
        }
      }

      if (createMode.value) {
        await $fetch<any, string & {}>('/api/recovery-context/journey', {
          method: 'POST',
          body: {
            timestamp: new Date(journeyForm.timestamp).toISOString(),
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
            body: {
              timestamp: new Date(journeyForm.timestamp).toISOString(),
              eventType: journeyForm.eventType,
              category: journeyForm.category,
              severity: Number(journeyForm.severity),
              description: journeyForm.description || null
            }
          }
        )
      } else if (isCheckin.value && selectedItem.value) {
        await $fetch<any, string & {}>(`/api/checkin/${selectedItem.value.sourceRecordId}`, {
          method: 'PATCH',
          body: {
            questions: checkinForm.questions,
            userNotes: checkinForm.userNotes || null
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
            method: 'DELETE'
          }
        )
      } else if (selectedItem.value.kind === 'daily_checkin') {
        await $fetch<any, string & {}>(`/api/checkin/${selectedItem.value.sourceRecordId}`, {
          method: 'DELETE'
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
