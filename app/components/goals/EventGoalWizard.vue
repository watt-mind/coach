<template>
  <div class="space-y-6">
    <!-- Step 1: Goal Type Selection -->
    <div v-if="step === 1" class="space-y-6">
      <div class="flex items-center justify-between">
        <h3 class="text-base font-semibold text-highlighted">{{ t('wizard_training_for') }}</h3>
        <UButton
          :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
          icon="i-ph-x-bold"
          variant="ghost"
          color="neutral"
          size="sm"
          @click="
            () => {
              void emit('close')
            }
          "
        />
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <button
          v-for="type in goalTypes"
          :key="type.id"
          :aria-pressed="selectedType === type.id"
          class="p-4 rounded-lg border-2 text-left transition-all hover:border-primary hover:bg-primary/5 dark:hover:bg-primary/10"
          :class="selectedType === type.id ? 'border-primary bg-primary/5' : 'border-default'"
          @click="
            () => {
              void selectType(type.id)
            }
          "
        >
          <div class="p-2 rounded-lg w-fit mb-3" :class="type.color">
            <UIcon :name="type.icon" class="w-6 h-6" />
          </div>
          <div class="font-semibold">{{ type.label }}</div>
          <div class="text-sm text-muted mt-1">{{ type.description }}</div>
        </button>
      </div>
    </div>

    <!-- Step 2: Select Event (Only for EVENT type) -->
    <div v-else-if="step === 2 && selectedType === 'EVENT'" class="space-y-6">
      <div class="flex items-center justify-between mb-4">
        <div class="flex items-center gap-3">
          <UButton
            :aria-label="$t({ key: 'a11y_back', ns: 'common' })"
            icon="i-ph-arrow-left-bold"
            variant="ghost"
            size="sm"
            :disabled="isEditMode && missingRequiredEvent"
            @click="
              () => {
                if (!isEditMode || !missingRequiredEvent) step = isEditMode ? 3 : 1
              }
            "
          />
          <h3 class="text-base font-semibold text-highlighted">{{ t('wizard_select_event') }}</h3>
        </div>
        <UButton
          :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
          icon="i-ph-x-bold"
          variant="ghost"
          color="neutral"
          size="sm"
          @click="
            () => {
              void emit('close')
            }
          "
        />
      </div>

      <div class="space-y-4">
        <div v-if="loadingEvents" class="flex justify-center py-12">
          <div class="text-center">
            <UIcon
              name="i-ph-circle-notch-bold"
              class="w-8 h-8 animate-spin text-primary mx-auto mb-2"
            />
            <p class="text-sm text-muted">{{ t('wizard_loading_events') }}</p>
          </div>
        </div>

        <div
          v-else-if="eventsFailed"
          role="alert"
          class="text-center py-12 border-2 border-dashed border-default rounded-lg"
        >
          <UIcon name="i-ph-warning-circle-bold" class="w-12 h-12 text-dimmed mx-auto mb-3" />
          <p class="text-muted text-sm mb-4">{{ tEvents('page_toast_load_failed') }}</p>
          <UButton
            color="neutral"
            variant="outline"
            icon="i-ph-arrow-clockwise-bold"
            @click="
              () => {
                void fetchUserEvents()
              }
            "
          >
            {{ $t({ key: 'retry', ns: 'common' }) }}
          </UButton>
        </div>

        <div
          v-else-if="userEvents.length === 0"
          class="text-center py-12 border-2 border-dashed border-default rounded-lg"
        >
          <UIcon name="i-ph-calendar-blank-bold" class="w-12 h-12 text-dimmed mx-auto mb-3" />
          <h4 class="text-sm font-semibold text-highlighted mb-1">{{ t('wizard_no_events') }}</h4>
          <p class="text-muted text-sm mb-4">{{ t('wizard_no_events_hint') }}</p>
          <UButton to="/events" color="neutral" variant="outline" icon="i-ph-plus-bold">
            {{ t('wizard_go_to_events') }}
          </UButton>
        </div>

        <div v-else class="space-y-3">
          <template v-for="(section, index) in eventSections" :key="section.title">
            <div class="flex justify-between items-center mb-2" :class="{ 'pt-3': index > 0 }">
              <h4 class="text-sm font-semibold text-highlighted">{{ section.title }}</h4>
              <span
                v-if="index === 0 && form.eventIds.length > 0"
                class="text-xs text-primary font-semibold"
                >{{ t('wizard_selected', { count: form.eventIds.length }) }}</span
              >
            </div>
            <div
              v-for="event in section.events"
              :key="event.id"
              v-press
              :aria-pressed="form.eventIds.includes(event.id)"
              class="p-4 rounded-lg border cursor-pointer transition-all flex justify-between items-center group"
              :class="
                form.eventIds.includes(event.id)
                  ? 'border-primary bg-primary/5 ring-1 ring-primary'
                  : 'border-default hover:border-primary/50'
              "
              @click="
                () => {
                  void toggleUserEvent(event)
                }
              "
            >
              <div>
                <div
                  class="font-medium text-lg"
                  :class="form.eventIds.includes(event.id) ? 'text-primary' : ''"
                >
                  {{ event.title }}
                </div>
                <div class="text-sm text-muted mt-1 flex items-center gap-2">
                  <UIcon name="i-ph-calendar-blank-bold" class="w-4 h-4" />
                  {{ formatEventDays(event) }}
                  <span class="w-1 h-1 rounded-full bg-accented" />
                  {{ eventTypeLabel(tEvents, event.type) }}
                </div>
              </div>
              <div
                class="w-6 h-6 rounded-full border flex items-center justify-center transition-colors"
                :class="
                  form.eventIds.includes(event.id)
                    ? 'bg-primary border-primary text-inverted'
                    : 'border-accented group-hover:border-primary'
                "
              >
                <UIcon
                  v-if="form.eventIds.includes(event.id)"
                  name="i-ph-check-bold"
                  class="w-4 h-4"
                />
              </div>
            </div>
          </template>

          <div class="pt-6 flex justify-end">
            <UButton
              size="lg"
              color="primary"
              icon="i-ph-arrow-right-bold"
              :disabled="missingRequiredEvent"
              @click="
                () => {
                  step = 3
                }
              "
            >
              {{
                isEditMode
                  ? t('wizard_back_to_config')
                  : t('wizard_continue_events', { count: form.eventIds.length })
              }}
            </UButton>
          </div>
        </div>
      </div>
    </div>

    <!-- Step 3: Configuration -->
    <div v-else-if="step === 3" ref="configuration" class="space-y-8">
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-3">
          <UButton
            :aria-label="$t({ key: 'a11y_back', ns: 'common' })"
            icon="i-ph-arrow-left-bold"
            variant="ghost"
            size="sm"
            :disabled="saving"
            @click="
              () => {
                isEditMode ? emit('close') : selectedType === 'EVENT' ? (step = 2) : (step = 1)
              }
            "
          />
          <h3 class="text-base font-semibold text-highlighted">
            {{
              isEditMode
                ? t('wizard_edit_goal')
                : t('wizard_configure', { type: selectedTypeLabel })
            }}
          </h3>
        </div>
        <UButton
          :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
          icon="i-ph-x-bold"
          variant="ghost"
          color="neutral"
          size="sm"
          @click="
            () => {
              void emit('close')
            }
          "
        />
      </div>

      <!-- Typing made while the goal saves would be lost when the wizard closes -->
      <div class="space-y-6" :inert="saving">
        <!-- Primary Information Group -->
        <div class="p-4 bg-muted rounded-xl border border-default space-y-6">
          <UFormField :error="errors.title">
            <template #label>
              <div class="flex items-center gap-2 text-base font-semibold">
                <UIcon name="i-ph-tag-bold" class="w-5 h-5 text-primary" />
                {{ t('wizard_goal_title') }}
              </div>
            </template>
            <UInput
              v-model="form.title"
              :aria-label="t('wizard_goal_title')"
              :placeholder="t('wizard_title_example')"
              size="xl"
              class="w-full"
            />
            <template #help>
              {{ t('wizard_title_help') }}
            </template>
          </UFormField>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-6">
            <UFormField :error="errors.targetDate">
              <template #label>
                <div class="flex items-center gap-2 text-base font-semibold">
                  <UIcon name="i-ph-calendar-blank-bold" class="w-5 h-5 text-primary" />
                  {{ t('wizard_deadline') }}
                </div>
              </template>
              <UInput
                v-model="deadline"
                :aria-label="t('wizard_deadline')"
                type="date"
                size="xl"
                class="w-full"
              />
            </UFormField>

            <UFormField>
              <template #label>
                <div class="flex items-center gap-2 text-base font-semibold">
                  <UIcon name="i-ph-flag-bold" class="w-5 h-5 text-primary" />
                  {{ t('wizard_priority') }}
                </div>
              </template>
              <USelect
                v-model="form.priority"
                :aria-label="t('wizard_priority')"
                :items="priorityItems"
                size="xl"
                class="w-full"
              />
            </UFormField>
          </div>
        </div>

        <!-- Goal Type Specific Targets -->
        <div class="p-4 bg-muted rounded-xl space-y-6">
          <div v-if="selectedType === 'EVENT'" class="space-y-6">
            <UFormField v-if="form.eventIds.length > 1" :label="t('wizard_select_event')">
              <USelect
                :model-value="form.eventId"
                :items="raceTypeEvents"
                size="xl"
                class="w-full"
                @update:model-value="selectRaceForType"
              />
            </UFormField>
            <UFormField v-if="form.eventIds.length <= 1 || form.eventId">
              <template #label>
                <div class="flex items-center gap-2 font-medium">
                  <UIcon name="i-ph-trophy-bold" class="w-4 h-4 text-muted" />
                  {{ t('wizard_event_type') }}
                </div>
              </template>
              <USelect
                v-model="form.eventType"
                :aria-label="t('wizard_event_type')"
                :items="eventSubTypeItems"
                size="xl"
                class="w-full"
                @update:model-value="
                  () => {
                    raceTypeChosen = true
                  }
                "
              />
            </UFormField>
          </div>

          <div v-else-if="selectedType === 'BODY_COMPOSITION'" class="space-y-6">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <UFormField :error="isWeightGoal ? errors.startValue : errors.currentValue">
                <template #label>
                  <div class="flex items-center gap-2 font-medium">
                    <UIcon name="i-ph-scales-bold" class="w-4 h-4 text-muted" />
                    {{ bodyFieldLabels.start }}
                  </div>
                </template>
                <UInputNumber
                  v-model="bodyValue"
                  :aria-label="bodyFieldLabels.start"
                  size="xl"
                  :placeholder="inPounds ? '200.0' : '90.0'"
                  :step="0.1"
                  class="w-full"
                />
              </UFormField>
              <UFormField :error="errors.targetValue">
                <template #label>
                  <div class="flex items-center gap-2 font-medium">
                    <UIcon name="i-ph-trend-down-bold" class="w-4 h-4 text-muted" />
                    {{ bodyFieldLabels.target }}
                  </div>
                </template>
                <UInputNumber
                  v-model="targetWeight"
                  :aria-label="bodyFieldLabels.target"
                  size="xl"
                  :placeholder="inPounds ? '190.0' : '85.0'"
                  :step="0.1"
                  class="w-full"
                />
              </UFormField>
            </div>
          </div>

          <div v-else-if="selectedType === 'PERFORMANCE'" class="space-y-6">
            <UFormField>
              <template #label>
                <div class="flex items-center gap-2 font-medium">
                  <UIcon name="i-ph-chart-bar-bold" class="w-4 h-4 text-muted" />
                  {{ t('wizard_metric_improve') }}
                </div>
              </template>
              <USelect
                v-model="form.metric"
                :aria-label="t('wizard_metric_improve')"
                :items="metricItems"
                size="xl"
                class="w-full"
                @update:model-value="
                  () => {
                    resetValuesOfOtherMetric()
                  }
                "
              />
            </UFormField>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <UFormField :error="isEditMode ? errors.currentValue : errors.startValue">
                <template #label>
                  <div class="flex items-center gap-2 font-medium">
                    <UIcon name="i-ph-arrow-circle-right-bold" class="w-4 h-4 text-muted" />
                    {{ t('wizard_current_value') }}
                  </div>
                </template>
                <UInput
                  v-if="liveCurrentValue"
                  :model-value="liveCurrentValue.text"
                  :aria-label="t('wizard_current_value')"
                  readonly
                  size="xl"
                  class="w-full"
                />
                <UInputNumber
                  v-else
                  v-model="performanceValue"
                  :aria-label="t('wizard_current_value')"
                  size="xl"
                  placeholder="250"
                  :step-snapping="false"
                  class="w-full"
                />
                <template v-if="liveCurrentValue" #help>
                  <UButton
                    :to="liveCurrentValue.settingsPath"
                    variant="link"
                    color="neutral"
                    size="sm"
                    class="p-0"
                  >
                    {{ t(liveCurrentValue.hintKey) }}
                  </UButton>
                </template>
              </UFormField>
              <UFormField :error="errors.targetValue">
                <template #label>
                  <div class="flex items-center gap-2 font-medium">
                    <UIcon name="i-ph-target-bold" class="w-4 h-4 text-muted" />
                    {{ t('wizard_target_value') }}
                  </div>
                </template>
                <UInputNumber
                  v-model="targetWeight"
                  :aria-label="t('wizard_target_value')"
                  size="xl"
                  placeholder="275"
                  :step-snapping="false"
                  class="w-full"
                />
              </UFormField>
            </div>
          </div>

          <div v-else-if="selectedType === 'CONSISTENCY'" class="space-y-6">
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-6">
              <UFormField class="sm:col-span-2" :error="errors.targetValue">
                <template #label>
                  <div class="flex items-center gap-2 font-medium">
                    <UIcon name="i-ph-arrows-clockwise-bold" class="w-4 h-4 text-muted" />
                    {{ t('wizard_weekly_commitment') }}
                  </div>
                </template>
                <UInputNumber
                  v-model="form.targetValue"
                  :aria-label="t('wizard_weekly_commitment')"
                  size="xl"
                  placeholder="10"
                  :step-snapping="
                    getWeeklyMetric({ type: selectedType, metric: form.metric }) === 'workouts'
                  "
                  class="w-full"
                />
              </UFormField>
              <UFormField :label="t('wizard_metric')">
                <USelect
                  v-model="form.metric"
                  :items="unitItems"
                  size="xl"
                  class="w-full"
                  @update:model-value="
                    () => {
                      resetValuesOfOtherMetric()
                    }
                  "
                />
              </UFormField>
            </div>
            <p class="text-xs text-muted flex items-center gap-1">
              <UIcon name="i-ph-info-bold" class="w-4 h-4" />
              {{ t('wizard_consistency_note') }}
            </p>
          </div>
        </div>

        <!-- Event Summary (Already selected in Step 2) -->
        <template v-if="selectedType === 'EVENT'">
          <div class="space-y-4">
            <div class="flex items-center justify-between px-1">
              <h4 class="text-sm font-semibold text-highlighted">
                {{ t('wizard_linked_events', { count: selectedEvents.length }) }}
              </h4>
              <UButton
                v-if="isEditMode"
                variant="ghost"
                color="primary"
                size="xs"
                icon="i-ph-note-pencil-bold"
                @click="
                  () => {
                    step = 2
                  }
                "
              >
                {{ t('wizard_manage_events') }}
              </UButton>
            </div>
            <div
              v-for="event in selectedEvents"
              :key="event.id"
              v-press
              class="p-4 bg-muted hover:bg-muted rounded-xl border border-default relative overflow-hidden cursor-pointer transition-colors group/event"
              @click="
                () => {
                  void openEventUrl(event.id)
                }
              "
            >
              <div class="absolute top-0 right-0 p-2 opacity-10">
                <UIcon name="i-ph-calendar-blank-bold" class="w-12 h-12" />
              </div>

              <div class="flex items-center justify-between mb-3 relative z-10">
                <div
                  class="font-semibold text-highlighted group-hover/event:text-primary transition-colors"
                >
                  {{ event.title }}
                </div>
                <UIcon
                  name="i-ph-arrow-square-out-bold"
                  class="w-4 h-4 text-muted group-hover/event:text-primary transition-colors"
                />
              </div>

              <div class="grid grid-cols-2 sm:grid-cols-4 gap-4 relative z-10">
                <div>
                  <span class="text-xs text-muted block font-medium">{{ t('wizard_date') }}</span>
                  <span class="text-sm font-medium">{{ formatEventDays(event) }}</span>
                </div>
                <div>
                  <span class="text-xs text-muted block font-medium">{{ t('wizard_type') }}</span>
                  <span class="text-sm font-medium">{{
                    event.type ? eventTypeLabel(tEvents, event.type) : t('wizard_not_available')
                  }}</span>
                </div>
                <div>
                  <span class="text-xs text-muted block font-medium">{{
                    t('wizard_distance')
                  }}</span>
                  <span class="text-sm font-medium">{{ formatDistance(event) }}</span>
                </div>
                <div>
                  <span class="text-xs text-muted block font-medium">{{
                    t('wizard_elevation')
                  }}</span>
                  <span class="text-sm font-medium">{{
                    event.elevation != null
                      ? `${formatNumber(elevationValue(event.elevation))} ${elevationUnit}`
                      : t('wizard_not_available')
                  }}</span>
                </div>
              </div>
            </div>
          </div>
        </template>

        <!-- Description Group -->
        <div class="p-4 bg-muted rounded-xl border border-default">
          <UFormField>
            <template #label>
              <div class="flex items-center gap-2 text-base font-semibold">
                <UIcon name="i-ph-note-pencil-bold" class="w-5 h-5 text-primary" />
                {{ t('wizard_notes') }}
              </div>
            </template>
            <UTextarea
              v-model="form.description"
              :aria-label="t('wizard_notes')"
              :placeholder="t('wizard_notes_placeholder')"
              :rows="5"
              size="xl"
              class="w-full"
            />
          </UFormField>
        </div>

        <div class="pt-6 flex justify-end">
          <UButton
            size="xl"
            color="primary"
            :loading="saving"
            icon="i-ph-check-bold"
            class="px-10"
            @click="
              () => {
                void saveGoal()
              }
            "
          >
            {{ isEditMode ? t('wizard_update') : t('wizard_create') }}
          </UButton>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { eventLastDay } from '#shared/event-dates'
  import { BODY_RANGES } from '#shared/body-ranges'
  import { findGoalErrors } from '#shared/goal-checks'
  import type { CheckedGoalField, GoalError } from '#shared/goal-checks'
  import { eventTypeLabel } from '~/utils/event-labels'
  import {
    getGoalLiveMetric,
    getWeeklyMetric,
    isActiveGoal,
    measuresSomethingElse
  } from '../../../shared/goal-current-value'
  import { sportForRaceType } from '../../../shared/race-types'

  import { LBS_TO_KG } from '~/utils/metrics'

  const toast = useToast()
  const { serverError } = useServerMessage()
  const user = useUserStore()
  const { distanceUnit, elevationUnit, eventDistanceValue, elevationValue } = useDistanceUnits()
  const props = defineProps<{
    goal?: any
    hideApproach?: boolean
    /** The profile's values that some goals follow, as /api/goals returns them */
    liveValues?: { weight?: number | null; ftp?: number | null } | null
    /** A suggested event goal, still in need of its event */
    prefill?: {
      title: string
      description?: string
      priority?: string
      rationale?: string
      metric?: string
      currentValue?: number
      targetValue?: number
    } | null
  }>()

  const emit = defineEmits(['close', 'created', 'updated'])
  const { getUserLocalDate, timezone } = useFormat()

  const { t } = useTranslate('goals')
  const { t: tEvents } = useTranslate('events')
  const { formatLocalizedDateRange } = useLocalizedDate()

  // Event dates are calendar days at UTC midnight.
  const formatEventDays = (event: any) =>
    formatLocalizedDateRange(event.date, event.endDate, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC'
    })

  const priorityItems = computed(() => [
    { label: t.value('wizard_option_high'), value: 'HIGH' },
    { label: t.value('wizard_option_medium'), value: 'MEDIUM' },
    { label: t.value('wizard_option_low'), value: 'LOW' }
  ])
  const metricItems = computed(() => [
    { label: t.value('metric_ftp'), value: 'FTP (Watts)' },
    { label: t.value('metric_vo2max'), value: 'VO2 Max' },
    { label: t.value('metric_pace_5k'), value: '5k Pace (min/km)' },
    { label: t.value('metric_pace_10k'), value: '10k Pace (min/km)' },
    { label: t.value('metric_max_hr'), value: 'Max Heart Rate' }
  ])
  const unitItems = computed(() => [
    { label: t.value('metric_hours'), value: 'Hours' },
    { label: t.value('metric_workouts'), value: 'Workouts' },
    { label: 'TSS', value: 'TSS' }
  ])

  const isEditMode = computed(() => !!props.goal)
  const step = ref(1)
  const selectedType = ref('')
  const eventSource = ref('manual') // 'manual' or 'calendar'
  const userEvents = ref<any[]>([])
  const loadingEvents = ref(false)
  const eventsFailed = ref(false)
  const saving = ref(false)

  const form = reactive({
    title: '',
    description: '',
    priority: 'MEDIUM',
    startValue: undefined as number | undefined,
    currentValue: undefined as number | null | undefined,
    targetValue: undefined as number | undefined,
    targetDate: undefined as string | undefined,
    eventDate: undefined as string | undefined,
    eventType: '',
    distance: undefined as number | undefined,
    elevation: undefined as number | undefined,
    expectedDuration: undefined as number | undefined,
    terrain: 'Rolling',
    phase: '',
    metric: '',
    eventId: undefined as string | undefined,
    eventIds: [] as string[],
    externalId: undefined as string | undefined,
    source: undefined as string | undefined
  })

  const missingRequiredEvent = computed(() => {
    const hadEvents = props.goal?.events?.length ?? Boolean(props.goal?.eventId)
    return !form.eventIds.length && (!isEditMode.value || !!hadEvents)
  })
  const blankForm = { ...form }
  const inPounds = computed(
    () =>
      user.profile?.weightUnits === 'Pounds' &&
      getGoalLiveMetric({ type: selectedType.value, metric: form.metric }) === 'weight'
  )
  const weightUnit = computed(() => (inPounds.value ? 'lb' : 'kg'))
  function displayValue(value: number | undefined) {
    return value != null && inPounds.value ? Number((value / LBS_TO_KG).toFixed(1)) : value
  }
  function storedValue(value: number | undefined) {
    return value != null && inPounds.value ? value * LBS_TO_KG : value
  }
  function weightField(field: 'startValue' | 'targetValue') {
    return computed({
      get: () => displayValue(form[field]),
      set: (value) => {
        form[field] = storedValue(value)
      }
    })
  }
  const startWeight = weightField('startValue')
  const targetWeight = weightField('targetValue')

  // A new goal's current value is its starting value; a saved goal keeps the two apart.
  const performanceValue = computed({
    get: () => displayValue((isEditMode.value ? form.currentValue : form.startValue) ?? undefined),
    set: (value) => {
      if (isEditMode.value) form.currentValue = storedValue(value) ?? null
      else form.startValue = storedValue(value)
    }
  })

  const isWeightGoal = computed(
    () => getGoalLiveMetric({ type: selectedType.value, metric: form.metric }) === 'weight'
  )
  // A weight goal asks for its starting weight; the form calls any other value the current one.
  const bodyValue = computed({
    get: () => (isWeightGoal.value ? startWeight.value : performanceValue.value),
    set: (value) => {
      if (isWeightGoal.value) startWeight.value = value
      else performanceValue.value = value
    }
  })

  const isOtherMeasure = () =>
    isEditMode.value && measuresSomethingElse(props.goal, { ...form, type: selectedType.value })

  /** The values of the old metric say nothing about the new one, so a changed goal starts anew. */
  function resetValuesOfOtherMetric() {
    if (!isEditMode.value) return
    const isOther = isOtherMeasure()
    form.startValue = isOther ? undefined : props.goal.startValue
    form.currentValue = isOther ? undefined : initialCurrentValue
  }

  /** Set when the current value follows the profile, so that a value typed here would not show. */
  const liveCurrentValue = computed(() => {
    // A goal that has ended keeps the value it ended with.
    if (props.goal && !isActiveGoal(props.goal)) return null
    const metric = getGoalLiveMetric({ ...form, type: selectedType.value })
    const value = metric && props.liveValues?.[metric]
    if (!value) return null
    return metric === 'ftp'
      ? {
          value,
          text: `${formatNumber(value)} W`,
          hintKey: 'wizard_current_from_ftp',
          settingsPath: '/profile/settings?tab=sports'
        }
      : {
          value,
          text: `${formatNumber(displayValue(value)!, 1, { trimZeros: true })} ${weightUnit.value}`,
          hintKey: 'wizard_current_from_weight',
          settingsPath: '/profile/settings?tab=basic'
        }
  })

  // Without a weight behind it, a body goal has plain values.
  const bodyFieldLabels = computed(() =>
    isWeightGoal.value
      ? {
          start: `${t.value('wizard_start_weight')} (${weightUnit.value})`,
          target: `${t.value('wizard_target_weight')} (${weightUnit.value})`
        }
      : { start: t.value('wizard_current_value'), target: t.value('wizard_target_value') }
  )

  // Shown from the first attempt to save, and gone as soon as the value is right.
  const showErrors = ref(false)
  const configuration = ref<HTMLElement | null>(null)

  const errors = computed<Partial<Record<CheckedGoalField, string>>>(() => {
    if (!showErrors.value) return {}
    const found = findGoalErrors(
      {
        type: selectedType.value,
        metric: form.metric,
        title: form.title,
        targetDate: form.targetDate,
        startValue: form.startValue,
        currentValue: isEditMode.value ? form.currentValue : undefined,
        // Undefined would stand for the saved target, which an emptied field replaces.
        targetValue: form.targetValue ?? null
      },
      getUserLocalDate().toISOString().slice(0, 10),
      props.goal && {
        ...props.goal,
        targetDate:
          props.goal.targetDate &&
          formatStoredDay(props.goal.targetDate, timezone.value, 'yyyy-MM-dd')
      }
    )
    return Object.fromEntries(
      Object.entries(found).map(([field, error]) => [field, goalErrorText(error)])
    )
  })

  function goalErrorText(error: GoalError) {
    if (error !== 'weight') return t.value(`wizard_error_${error}`)
    const { min, max } = BODY_RANGES.weight
    return t.value('wizard_error_range', {
      min: `${Math.ceil(displayValue(min)!)} ${weightUnit.value}`,
      max: `${Math.floor(displayValue(max)!)} ${weightUnit.value}`
    })
  }

  // The race type is only saved when the user picks one, so other edits leave it alone.
  const raceTypeChosen = ref(false)

  const goalTypes = computed(() => [
    {
      id: 'EVENT',
      label: t.value('type_event'),
      description: t.value('type_event_desc'),
      icon: 'i-ph-calendar-blank-bold',
      color: 'bg-elevated text-muted'
    },
    {
      id: 'BODY_COMPOSITION',
      label: t.value('type_body_composition'),
      description: t.value('type_body_composition_desc'),
      icon: 'i-ph-scales-bold',
      color: 'bg-elevated text-info'
    },
    {
      id: 'PERFORMANCE',
      label: t.value('type_performance'),
      description: t.value('type_performance_desc'),
      icon: 'i-ph-trend-up-bold',
      color: 'bg-warning/10 text-warning'
    },
    {
      id: 'CONSISTENCY',
      label: t.value('type_consistency'),
      description: t.value('type_consistency_desc'),
      icon: 'i-ph-arrows-clockwise-bold',
      color: 'bg-success/10 text-success'
    }
  ])

  const eventSubTypes = [
    'Road Race',
    'Criterium',
    'Time Trial',
    'Gran Fondo',
    'MTB (XC)',
    'MTB (Marathon)',
    'Gravel',
    'Cyclocross',
    'Social Ride',
    'Cyclotour',
    'Running (5k)',
    'Running (10k)',
    'Half Marathon',
    'Marathon',
    'Ultra',
    'Triathlon (Sprint)',
    'Triathlon (Olympic)',
    'Triathlon (70.3)',
    'Triathlon (Full)'
  ]

  const eventSubTypeItems = computed(() =>
    // An event can carry a race type that is not offered here.
    [...new Set([...eventSubTypes, form.eventType].filter(Boolean))].map((value) => ({
      label:
        value === 'Cyclotour'
          ? tEvents.value('type_cyclotour_toertocht')
          : eventTypeLabel(tEvents.value, value),
      value
    }))
  )

  const priorityOptions = [
    {
      value: 'HIGH',
      label: 'High Priority',
      description: 'This goal takes precedence over others in your training plan.',
      icon: 'i-ph-arrow-up-bold',
      color: 'text-error'
    },
    {
      value: 'MEDIUM',
      label: 'Medium Priority',
      description: 'Important, but balanced with other objectives.',
      icon: 'i-ph-minus-bold',
      color: 'text-warning'
    },
    {
      value: 'LOW',
      label: 'Low Priority',
      description: 'Nice to have, but flexible if conflicts arise.',
      icon: 'i-ph-arrow-down-bold',
      color: 'text-success'
    }
  ]

  const trainingPhases = [
    {
      id: 'BASE',
      label: 'Base',
      description: 'Build aerobic foundation and muscular endurance.',
      icon: 'i-ph-stack-bold'
    },
    {
      id: 'BUILD',
      label: 'Build',
      description: 'Raise FTP and improve specific race intensities.',
      icon: 'i-ph-chart-bar-bold'
    },
    {
      id: 'SPECIALTY',
      label: 'Specialty / Peak',
      description: 'Maximum specificity and race simulation.',
      icon: 'i-ph-target-bold'
    },
    {
      id: 'TRANSITION',
      label: 'Transition',
      description: 'Unstructured maintenance and recovery.',
      icon: 'i-ph-sun-bold'
    }
  ]

  const selectedTypeLabel = computed(
    () => goalTypes.value.find((type) => type.id === selectedType.value)?.label || ''
  )

  const selectedEvents = computed(() => {
    // Until the list is there, the goal's own copy of its events stands in.
    const known = userEvents.value.length ? userEvents.value : (props.goal?.events ?? [])
    return known.filter((e: any) => e.date && form.eventIds.includes(e.id))
  })

  const raceTypeEvents = computed(() =>
    selectedEvents.value.map((event: any) => ({
      value: event.id,
      label: `${event.title} · ${formatEventDays(event)}`
    }))
  )

  function selectRaceForType(id: string) {
    form.eventId = id
    form.eventType = selectedEvents.value.find((event: any) => event.id === id)?.subType || ''
    raceTypeChosen.value = false
  }

  /** Events to come or under way, then those that are over, the latest first. */
  const eventSections = computed(() => {
    const today = getUserLocalDate().toISOString().slice(0, 10)
    const isOver = (event: any) => eventLastDay(event) < today
    return [
      {
        title: t.value('wizard_upcoming_events'),
        events: userEvents.value.filter((event) => !isOver(event))
      },
      {
        title: t.value('wizard_past_events'),
        events: userEvents.value.filter(isOver).reverse()
      }
    ].filter(({ events }) => events.length > 0)
  })

  function formatDistance(event: { distance?: number | null }) {
    const distance = event.distance ?? props.goal?.distance
    return distance == null
      ? t.value('wizard_not_available')
      : `${formatNumber(eventDistanceValue(distance), 1, { trimZeros: true })} ${distanceUnit.value}`
  }

  // Proxy to handle unified date input in Step 3
  // Decoupled from eventDate to avoid confusing side effects when editing goals
  const deadline = computed({
    get: () => form.targetDate,
    set: (val) => {
      form.targetDate = val
    }
  })

  const phaseRecommendation = computed(() => {
    if (!form.eventDate) return "We'll suggest a phase once you set an event date."

    const today = getUserLocalDate()
    const event = new Date(form.eventDate)
    const weeksToEvent = Math.ceil((event.getTime() - today.getTime()) / (1000 * 60 * 60 * 24 * 7))

    if (weeksToEvent > 12)
      return `You have ${weeksToEvent} weeks. We recommend starting with a **Base Phase**.`
    if (weeksToEvent > 4)
      return `You have ${weeksToEvent} weeks. We recommend moving into the **Build Phase**.`
    if (weeksToEvent > 0)
      return `Race is only ${weeksToEvent} weeks away! Time for **Specialty and Peak** work.`
    return 'The event date has already passed.'
  })

  async function fetchUserEvents() {
    eventSource.value = 'calendar'
    loadingEvents.value = true
    eventsFailed.value = false
    try {
      const data = (await ($fetch as any)('/api/events')) as any[]
      userEvents.value = data
    } catch (error) {
      console.error('Failed to fetch events', error)
      eventsFailed.value = true
    } finally {
      loadingEvents.value = false
    }
  }

  function latestEventDay() {
    return selectedEvents.value.map(eventLastDay).sort().at(-1)
  }

  let generatedTitle = ''
  let generatedDescription = ''
  function updateWording(title: string, description: string) {
    if (isEditMode.value || props.prefill) return
    if (form.title === generatedTitle) form.title = generatedTitle = title
    if (form.description === generatedDescription)
      form.description = generatedDescription = description
  }

  function toggleUserEvent(event: any) {
    // A deadline that was typed in stays; one taken from the events follows the selection.
    // So does the one that an event goal kept from its deleted events.
    const isKept = props.goal?.events?.length === 0 && form.targetDate === openedTargetDate
    const followsEvents = !form.targetDate || form.targetDate === latestEventDay() || isKept
    const index = form.eventIds.indexOf(event.id)
    if (index === -1) {
      form.eventIds.push(event.id)
    } else {
      form.eventIds.splice(index, 1)
    }
    if (followsEvents) form.targetDate = latestEventDay()

    // Update form details based on the LAST selected event (as primary)
    if (form.eventIds.length > 0) {
      const lastId = form.eventIds[form.eventIds.length - 1]
      const primaryEvent = userEvents.value.find((e) => e.id === lastId)

      if (primaryEvent) {
        updateWording(
          form.eventIds.length > 1
            ? t.value('wizard_title_and_others', { title: primaryEvent.title })
            : primaryEvent.title,
          primaryEvent.description || ''
        )

        form.eventDate = new Date(primaryEvent.date).toISOString().split('T')[0]
        form.eventId = primaryEvent.id // Keep for compat

        form.distance = primaryEvent.distance ?? undefined
        form.elevation = primaryEvent.elevation ?? undefined
        form.expectedDuration = primaryEvent.expectedDuration ?? undefined
        form.eventType = primaryEvent.subType || ''
        raceTypeChosen.value = false
        form.terrain = primaryEvent.terrain ?? 'Rolling'
      }
    } else {
      // Reset if empty
      form.eventId = undefined
      updateWording('', '')
      form.eventDate = undefined
    }
  }

  function selectType(id: string) {
    // Nothing from the abandoned flow may reach the new goal
    if (selectedType.value && selectedType.value !== id) {
      const { title, description, priority } = form
      // An event goal's wording comes from its event
      const keep = selectedType.value === 'EVENT' ? { priority } : { title, description, priority }
      generatedTitle = generatedDescription = ''
      Object.assign(form, blankForm, { eventIds: [] }, keep)
      raceTypeChosen.value = false
    }
    selectedType.value = id
    if (id === 'EVENT') {
      step.value = 2
      fetchUserEvents()
    } else {
      step.value = 3
    }
  }

  onMounted(() => {
    if (!props.prefill || props.goal) return
    form.title = props.prefill.title
    form.description = props.prefill.description || ''
    form.priority = props.prefill.priority || 'MEDIUM'
    const objective = {
      metric: props.prefill.metric || '',
      startValue: props.prefill.currentValue ?? undefined,
      targetValue: props.prefill.targetValue ?? undefined
    }
    // This form does not show these values, so impossible ones could not be corrected here.
    const { title: _title, ...impossible } = findGoalErrors(
      { type: 'EVENT', title: form.title, ...objective },
      ''
    )
    if (Object.keys(impossible).length === 0) Object.assign(form, objective)
    selectType('EVENT')
  })

  function openEventUrl(eventId: string) {
    window.open(`/events/${eventId}`, '_blank')
  }

  // Kept until the goal is saved, so that a retry after a lost answer does not create a second one.
  let newGoalId = safeRandomUUID()

  async function saveGoal() {
    if (isEditMode.value && selectedType.value === 'EVENT' && missingRequiredEvent.value) {
      step.value = 2
      return
    }
    showErrors.value = true
    if (Object.keys(errors.value).length > 0) {
      await nextTick()
      configuration.value?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
      return
    }
    showErrors.value = false
    saving.value = true
    const title = form.title.trim()

    // Construct AI Context
    let aiContext = `Type: ${selectedType.value}. Goal: ${title}.`
    // BASE used to be saved without being chosen, so it is not a preference.
    if (form.phase && form.phase !== 'BASE') aiContext += ` Phase Preference: ${form.phase}.`
    // The facts of linked races are read from the races, so that they are never out of date.
    if (selectedType.value === 'EVENT' && !form.eventIds.length) {
      if (form.eventType) aiContext += ` Race Type: ${form.eventType}.`
      if (form.distance) aiContext += ` Distance: ${form.distance}km.`
      if (form.elevation) aiContext += ` Elevation: ${form.elevation}m.`
      if (form.expectedDuration) aiContext += ` Expected Duration: ${form.expectedDuration}h.`
    }

    if (selectedType.value === 'EVENT' && props.prefill?.rationale) {
      aiContext += ` ${props.prefill.rationale}`
    }

    // Construct Payload
    const leaveOut = (field: string) => {
      if (!unconfirmed.has(field)) Reflect.deleteProperty(payload, field)
    }
    // A field emptied while editing also clears the saved value.
    const cleared = isEditMode.value ? null : undefined
    const payload: any = {
      title,
      description: form.description,
      priority: form.priority,
      startValue:
        !isEditMode.value && selectedType.value === 'PERFORMANCE' && liveCurrentValue.value
          ? liveCurrentValue.value.value
          : (form.startValue ?? cleared),
      targetValue: form.targetValue ?? cleared,
      type: selectedType.value,
      aiContext,
      // Weight goals have no metric field in this form
      metric:
        selectedType.value === 'BODY_COMPOSITION'
          ? (isEditMode.value && form.metric) || 'weight_kg'
          : form.metric || undefined,
      phase: form.phase || undefined,
      targetDate: form.targetDate
        ? `${form.targetDate}T00:00:00.000Z`
        : // null clears a saved deadline; a missing one is left out
          props.goal?.targetDate || unconfirmed.has('targetDate')
          ? null
          : undefined
    }

    // Only send the current value when it was changed, not the one the goal was opened with.
    if (
      isEditMode.value &&
      !liveCurrentValue.value &&
      (form.currentValue !== initialCurrentValue || unconfirmed.has('currentValue'))
    ) {
      payload.currentValue = form.currentValue ?? null
    }

    // A goal that measures something else now starts from the value entered for it.
    if (isOtherMeasure()) {
      payload.startValue = liveCurrentValue.value?.value ?? form.currentValue ?? null
      payload.currentValue = payload.startValue
    }

    // A deadline that was not touched is left out: the race may have moved since the form was opened.
    if (isEditMode.value && (form.targetDate || undefined) === openedTargetDate) {
      leaveOut('targetDate')
    }

    // Another tab may have changed what was left alone here, so only changes are sent.
    if (isEditMode.value) {
      const same = (...fields: (keyof typeof form)[]) =>
        fields.every((field) => form[field] === opened[field])
      if (title === opened.title.trim()) leaveOut('title')
      for (const field of ['description', 'priority', 'phase'] as const) {
        if (same(field)) leaveOut(field)
      }
      // The values are in the unit of the metric, so they go with a new one
      if (!isOtherMeasure()) {
        if (same('startValue')) leaveOut('startValue')
        if (same('targetValue')) leaveOut('targetValue')
      }
      // A weight goal saved without a metric still gets one
      if (opened.metric && same('metric')) leaveOut('metric')
      const sameType = selectedType.value === props.goal.type
      if (sameType) leaveOut('type')
      // The context repeats these values, so it only changes with them.
      const sameEvents =
        form.eventIds.length === opened.eventIds.length &&
        opened.eventIds.every((id) => form.eventIds.includes(id))
      const contextFields = ['eventType', 'distance', 'elevation', 'expectedDuration'] as const
      if (
        sameType &&
        sameEvents &&
        title === opened.title.trim() &&
        same('phase', ...contextFields)
      )
        leaveOut('aiContext')
    }

    // Handle Event Specifics
    if (selectedType.value === 'EVENT') {
      payload.eventId = form.eventId
      payload.eventIds = form.eventIds
      const openedIds = (props.goal?.events ?? []).map((event: any) => event.id)
      const hasSameEvents =
        openedIds.length === form.eventIds.length &&
        openedIds.every((id: string) => form.eventIds.includes(id))
      if (isEditMode.value && hasSameEvents) {
        leaveOut('eventId')
        leaveOut('eventIds')
      }
      if (raceTypeChosen.value) {
        payload.eventType = form.eventType
        payload.raceTypeChosen = true
        // The race it was picked for: the goal may have another one by now.
        if (isEditMode.value) {
          payload.raceTypeEventId =
            form.eventId && form.eventIds.includes(form.eventId)
              ? form.eventId
              : form.eventIds.length === 1
                ? form.eventIds[0]
                : undefined
        }
      }

      // Only send event metadata during creation. In edit mode, a newly picked race type is the
      // only thing that also changes the linked EVENT.
      if (!isEditMode.value) {
        if (form.eventDate) {
          payload.eventDate = `${form.eventDate}T00:00:00.000Z`
        }
        payload.distance = form.distance
        payload.elevation = form.elevation
        payload.duration = form.expectedDuration
        payload.terrain = form.terrain

        // If no existing event was selected, we can still create one via eventData
        if (!form.eventId && (form.externalId || form.eventDate)) {
          payload.eventData = {
            externalId: form.externalId,
            source: form.source,
            title,
            date: `${form.eventDate || form.targetDate}T00:00:00.000Z`,
            type: sportForRaceType(form.eventType),
            subType: form.eventType || undefined,
            distance: form.distance,
            elevation: form.elevation,
            expectedDuration: form.expectedDuration,
            terrain: form.terrain
          }
        }
      }
    }

    try {
      if (isEditMode.value) {
        await $fetch<any, string & {}>(`/api/goals/${props.goal.id}`, {
          method: 'PATCH',
          // The form is locked while it saves
          timeout: 60_000,
          body: payload
        })
        emit('updated')
      } else {
        const answer = await $fetch<any, string & {}>('/api/goals', {
          method: 'POST',
          timeout: 60_000,
          body: { ...payload, id: newGoalId }
        })
        newGoalId = safeRandomUUID()
        emit('created', answer?.goal)
      }
      emit('close')
    } catch (error: any) {
      // A refusal stored nothing; anything else may have
      if (isEditMode.value && !(error?.statusCode >= 400 && error.statusCode < 500)) {
        for (const field in payload) unconfirmed.add(field)
      }
      toast.add({
        title: t.value('wizard_save_failed'),
        description: serverError(error),
        color: 'error'
      })
    } finally {
      saving.value = false
    }
  }

  let initialCurrentValue: number | null | undefined
  let openedTargetDate: string | undefined
  // The form as the goal filled it
  let opened = { ...form }
  // Sent in a save whose answer never came: the server may hold either value
  const unconfirmed = new Set<string>()

  watchEffect(() => {
    if (props.goal) {
      selectedType.value = props.goal.type
      form.title = props.goal.title || ''
      form.description = props.goal.description || ''
      form.priority = props.goal.priority || 'MEDIUM'
      form.startValue = props.goal.startValue
      initialCurrentValue = props.goal.currentValue ?? props.goal.startValue
      form.currentValue = initialCurrentValue
      form.targetValue = props.goal.targetValue
      openedTargetDate = props.goal.targetDate
        ? formatStoredDay(props.goal.targetDate, timezone.value, 'yyyy-MM-dd')
        : undefined
      form.targetDate = openedTargetDate
      form.eventDate = props.goal.eventDate
        ? formatStoredDay(props.goal.eventDate, timezone.value, 'yyyy-MM-dd')
        : undefined
      // Event goals keep the race type on the event; older ones may have none at all.
      const onlyEvent = props.goal.events?.length === 1 ? props.goal.events[0] : undefined
      form.eventType = onlyEvent?.subType || props.goal.eventType || ''
      raceTypeChosen.value = false
      form.distance = props.goal.distance
      form.elevation = props.goal.elevation
      form.expectedDuration = props.goal.duration
      form.terrain = props.goal.terrain || 'Rolling'
      form.phase = props.goal.phase || ''
      form.metric = props.goal.metric || ''
      form.eventId = props.goal.eventId
      form.eventIds =
        props.goal.events?.map((e: any) => e.id) || (props.goal.eventId ? [props.goal.eventId] : []) // Note: events relation usually returns Event objects with id, not join table with eventId
      // toRaw, so that typing does not fill the form again
      const filled = toRaw(form)
      unconfirmed.clear()
      opened = { ...filled, eventIds: [...filled.eventIds] }

      if (selectedType.value === 'EVENT') {
        fetchUserEvents()
      }
      step.value = 3
    }
  })
</script>
