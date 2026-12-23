<template>
  <USlideover v-model:open="isOpen" side="right" :ui="{ content: 'sm:max-w-2xl' }">
    <template #content>
      <div class="flex h-full flex-col bg-white dark:bg-gray-950">
        <div
          class="border-b border-gray-200 bg-gray-50/80 px-5 py-5 dark:border-gray-800 dark:bg-gray-900/40"
        >
          <div class="flex items-start justify-between gap-4">
            <div class="max-w-xl">
              <div class="flex items-center gap-2">
                <div
                  class="flex size-10 items-center justify-center rounded-2xl bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300"
                >
                  <UIcon name="i-lucide-heart-handshake" class="size-5" />
                </div>
                <p class="text-[10px] font-black uppercase tracking-[0.24em] text-gray-400">
                  {{ t('recovery_context_label') }}
                </p>
              </div>
              <h2 class="mt-3 text-xl font-semibold text-gray-900 dark:text-white">
                {{ title }}
              </h2>
              <p class="mt-1 text-sm leading-relaxed text-gray-600 dark:text-gray-300">
                {{ subtitle }}
              </p>
            </div>
            <UButton
              :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
              color="neutral"
              variant="ghost"
              icon="i-lucide-x"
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
          <div
            v-if="selectedItem"
            class="rounded-2xl border border-gray-200 bg-white px-4 py-4 shadow-sm dark:border-gray-800 dark:bg-gray-900/60"
          >
            <div class="flex flex-wrap items-center gap-2">
              <UBadge :color="badgeColor" variant="subtle">{{ selectedItem.origin }}</UBadge>
              <UBadge v-if="selectedItem.severity" color="warning" variant="subtle">
                {{ t('recovery_context_severity', { value: selectedItem.severity }) }}
              </UBadge>
            </div>
            <p class="mt-3 text-sm text-gray-600 dark:text-gray-300">
              {{ selectedItem.description || t('recovery_context_no_details') }}
            </p>
          </div>

          <div v-if="isImported">
            <div
              class="rounded-2xl border border-sky-100 bg-sky-50/70 px-4 py-4 text-sm text-sky-900 dark:border-sky-950/40 dark:bg-sky-950/10 dark:text-sky-100"
            >
              <div class="flex items-start gap-3">
                <div
                  class="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-white text-sky-500 dark:bg-gray-900 dark:text-sky-300"
                >
                  <UIcon name="i-lucide-cloud-download" class="size-4" />
                </div>
                <div>
                  <p class="font-medium">{{ t('recovery_context_imported_title') }}</p>
                  <p class="mt-1 leading-relaxed text-sky-800/80 dark:text-sky-200/80">
                    {{ t('recovery_context_imported_description') }}
                  </p>
                </div>
              </div>
            </div>
          </div>

          <template v-else-if="isJourneyEvent || createMode">
            <div class="space-y-6">
              <div
                class="rounded-2xl border border-dashed border-gray-200 bg-gray-50/70 px-4 py-4 dark:border-gray-800 dark:bg-gray-900/40"
              >
                <p class="text-sm leading-relaxed text-gray-700 dark:text-gray-200">
                  {{ t('recovery_context_log_prompt') }}
                </p>
              </div>

              <div>
                <label
                  class="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-400"
                >
                  {{ t('recovery_context_what_happened') }}
                </label>
                <div class="grid gap-3 sm:grid-cols-2">
                  <button
                    v-for="option in journeyEventOptions"
                    :key="option.id"
                    type="button"
                    :class="[
                      'rounded-2xl border px-4 py-4 text-left transition',
                      isJourneyOptionActive(option)
                        ? 'border-primary-500 bg-primary-50 shadow-sm dark:bg-primary-950/30'
                        : 'border-gray-200 bg-white shadow-sm hover:border-primary-300 hover:bg-gray-50 dark:border-gray-800 dark:bg-gray-950 dark:hover:bg-gray-900'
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
                            ? 'bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-200'
                            : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300'
                        ]"
                      >
                        <UIcon :name="option.icon" class="size-4.5" />
                      </div>
                      <div class="min-w-0">
                        <p class="text-sm font-semibold text-gray-900 dark:text-white">
                          {{ option.title }}
                        </p>
                        <p class="mt-1 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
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
                <label
                  class="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-400"
                >
                  {{ t('recovery_context_how_much') }}
                </label>
                <div class="grid gap-3 sm:grid-cols-3">
                  <button
                    v-for="level in severityOptions"
                    :key="level.id"
                    type="button"
                    :class="[
                      'rounded-2xl border px-4 py-4 text-left transition',
                      selectedSeverityId === level.id
                        ? 'border-primary-500 bg-primary-50 shadow-sm dark:bg-primary-950/30'
                        : 'border-gray-200 bg-white shadow-sm hover:border-primary-300 hover:bg-gray-50 dark:border-gray-800 dark:bg-gray-950 dark:hover:bg-gray-900'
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
                              ? 'bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-200'
                              : 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-300'
                          ]"
                        >
                          <UIcon :name="level.icon" class="size-4" />
                        </div>
                        <p class="text-sm font-semibold text-gray-900 dark:text-white">
                          {{ level.label }}
                        </p>
                      </div>
                      <span class="text-xs font-semibold text-gray-400">{{ level.value }}/10</span>
                    </div>
                    <p class="mt-2 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
                      {{ level.description }}
                    </p>
                  </button>
                </div>
              </div>

              <div>
                <label
                  class="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-400"
                >
                  {{ t('recovery_context_when') }}
                </label>
                <div class="mb-3 flex flex-wrap gap-2">
                  <UButton
                    v-for="preset in timePresets"
                    :key="preset.id"
                    color="neutral"
                    :variant="selectedTimePreset === preset.id ? 'solid' : 'outline'"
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
                <UInput v-model="journeyForm.timestamp" type="datetime-local" class="w-full" />
              </div>

              <div>
                <p
                  class="rounded-xl bg-gray-50 px-3 py-3 text-xs leading-relaxed text-gray-500 dark:bg-gray-900 dark:text-gray-400"
                >
                  {{ t('recovery_context_severity_help') }}
                </p>
              </div>

              <div>
                <label
                  class="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-600 dark:text-gray-300"
                >
                  {{ t('recovery_context_tell_more') }}
                </label>
                <UTextarea
                  v-model="journeyForm.description"
                  :rows="6"
                  class="w-full"
                  :placeholder="t('recovery_context_description_placeholder')"
                />
                <p class="mt-2 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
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
                class="rounded-2xl border border-gray-200 px-4 py-3 dark:border-gray-800"
              >
                <p class="text-sm font-medium text-gray-900 dark:text-white">{{ question.text }}</p>
                <div class="mt-3">
                  <URadioGroup
                    v-model="question.answer"
                    :items="[
                      { label: t('recovery_context_answer_yes'), value: 'YES' },
                      { label: t('recovery_context_answer_no'), value: 'NO' }
                    ]"
                    orientation="horizontal"
                  />
                </div>
              </div>
              <div>
                <label
                  class="mb-1 block text-xs font-semibold uppercase tracking-widest text-gray-600 dark:text-gray-300"
                >
                  {{ t('recovery_context_notes') }}
                </label>
                <UTextarea
                  v-model="checkinForm.userNotes"
                  :rows="5"
                  class="w-full"
                  :placeholder="t('recovery_context_notes_placeholder')"
                />
              </div>
            </div>
          </template>
        </div>

        <div
          class="border-t border-gray-200 bg-white/90 px-5 py-4 backdrop-blur dark:border-gray-800 dark:bg-gray-950/90"
        >
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex gap-2">
              <UButton color="neutral" variant="outline" to="/fitness">
                {{ t('recovery_context_open_fitness') }}
              </UButton>
              <UButton
                v-if="canDelete"
                color="error"
                variant="ghost"
                icon="i-lucide-trash"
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
                variant="ghost"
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
    return `${selectedItem.value.origin} • ${formatLocalizedDate(selectedItem.value.startAt, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: timezone.value
    })}`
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
      icon: 'i-lucide-thermometer',
      category: 'FATIGUE',
      eventType: 'WELLNESS_CHECK'
    },
    {
      id: 'injury',
      title: t.value('recovery_context_option_injury_title'),
      subtitle: t.value('recovery_context_option_injury_subtitle'),
      icon: 'i-lucide-bandage',
      category: 'MUSCLE_PAIN',
      eventType: 'SYMPTOM'
    },
    {
      id: 'fatigue',
      title: t.value('recovery_context_option_fatigue_title'),
      subtitle: t.value('recovery_context_option_fatigue_subtitle'),
      icon: 'i-lucide-battery-warning',
      category: 'FATIGUE',
      eventType: 'SYMPTOM'
    },
    {
      id: 'sleep',
      title: t.value('recovery_context_option_sleep_title'),
      subtitle: t.value('recovery_context_option_sleep_subtitle'),
      icon: 'i-lucide-moon-star',
      category: 'SLEEP',
      eventType: 'WELLNESS_CHECK'
    },
    {
      id: 'mood',
      title: t.value('recovery_context_option_mood_title'),
      subtitle: t.value('recovery_context_option_mood_subtitle'),
      icon: 'i-lucide-cloud-lightning',
      category: 'MOOD',
      eventType: 'WELLNESS_CHECK'
    },
    {
      id: 'gi',
      title: t.value('recovery_context_option_gi_title'),
      subtitle: t.value('recovery_context_option_gi_subtitle'),
      icon: 'i-lucide-shell',
      category: 'GI_DISTRESS',
      eventType: 'SYMPTOM'
    },
    {
      id: 'cramping',
      title: t.value('recovery_context_option_cramping_title'),
      subtitle: t.value('recovery_context_option_cramping_subtitle'),
      icon: 'i-lucide-zap',
      category: 'CRAMPING',
      eventType: 'SYMPTOM'
    },
    {
      id: 'dizziness',
      title: t.value('recovery_context_option_dizziness_title'),
      subtitle: t.value('recovery_context_option_dizziness_subtitle'),
      icon: 'i-lucide-orbit',
      category: 'DIZZINESS',
      eventType: 'SYMPTOM'
    },
    {
      id: 'hunger',
      title: t.value('recovery_context_option_hunger_title'),
      subtitle: t.value('recovery_context_option_hunger_subtitle'),
      icon: 'i-lucide-utensils-crossed',
      category: 'HUNGER',
      eventType: 'SYMPTOM'
    },
    {
      id: 'note',
      title: t.value('recovery_context_option_note_title'),
      subtitle: t.value('recovery_context_option_note_subtitle'),
      icon: 'i-lucide-notebook-pen',
      category: 'FATIGUE',
      eventType: 'RECOVERY_NOTE'
    }
  ])

  const severityOptions = computed(() => [
    {
      id: 'mild',
      label: t.value('recovery_context_level_mild'),
      value: 3,
      icon: 'i-lucide-leaf',
      description: t.value('recovery_context_level_mild_description')
    },
    {
      id: 'moderate',
      label: t.value('recovery_context_level_moderate'),
      value: 6,
      icon: 'i-lucide-gauge',
      description: t.value('recovery_context_level_moderate_description')
    },
    {
      id: 'severe',
      label: t.value('recovery_context_level_severe'),
      value: 9,
      icon: 'i-lucide-triangle-alert',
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
        description:
          error?.data?.message || error?.message || t.value('recovery_context_try_again'),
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
        description:
          error?.data?.message || error?.message || t.value('recovery_context_try_again'),
        color: 'error'
      })
    } finally {
      deleting.value = false
    }
  }
</script>
