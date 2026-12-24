<template>
  <div class="space-y-6">
    <!-- Step 1: Select Type -->
    <div v-if="step === 1" class="space-y-4">
      <h3 class="text-base font-semibold text-highlighted">{{ t('wizard_main_goal') }}</h3>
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

    <!-- Step 2: Configure -->
    <div v-else-if="step === 2" class="space-y-6">
      <div class="flex items-center justify-between mb-6">
        <div class="flex items-center gap-3">
          <UButton
            :aria-label="$t({ key: 'a11y_back', ns: 'common' })"
            icon="i-ph-arrow-left-bold"
            variant="ghost"
            size="sm"
            @click="
              () => {
                step = 1
              }
            "
          />
          <h3 class="text-base font-semibold text-highlighted">
            {{ t('wizard_configure_goal', { type: selectedTypeLabel }) }}
          </h3>
        </div>
        <UButton
          v-if="aiSuggestionAvailable"
          icon="i-ph-sparkle-bold"
          size="sm"
          color="neutral"
          variant="outline"
          :loading="generatingSuggestion"
          @click="
            () => {
              void generateAiSuggestion()
            }
          "
        >
          {{ t('wizard_ai_suggest') }}
        </UButton>
      </div>

      <div class="space-y-5">
        <div>
          <label class="flex items-center gap-2 text-sm font-medium mb-2">
            <UIcon name="i-ph-tag-bold" class="w-4 h-4 text-muted" />
            {{ t('wizard_goal_title') }}
          </label>
          <UInput
            v-model="form.title"
            :aria-label="t('wizard_goal_title')"
            :placeholder="t('wizard_title_placeholder', { unit: userStore.weightUnitLabel })"
            size="lg"
            autofocus
          />
        </div>

        <!-- Body Composition Fields -->
        <template v-if="selectedType === 'BODY_COMPOSITION'">
          <div class="grid grid-cols-2 gap-4">
            <div>
              <label class="text-sm font-medium mb-2 block">{{ t('wizard_start_weight') }}</label>
              <UInputNumber
                v-model="form.startValue"
                :aria-label="t('wizard_start_weight')"
                placeholder="99.0"
                size="lg"
                :min="0"
                :step="0.1"
                :format-options="{ minimumFractionDigits: 1, maximumFractionDigits: 1 }"
              />
              <p class="text-xs text-muted mt-1">
                {{ t('wizard_current_weight_in', { unit: userStore.weightUnitLabel }) }}
              </p>
            </div>
            <div>
              <label class="text-sm font-medium mb-2 block">{{ t('wizard_target_weight') }}</label>
              <UInputNumber
                v-model="form.targetValue"
                :aria-label="t('wizard_target_weight')"
                placeholder="96.0"
                size="lg"
                :min="0"
                :step="0.1"
                :format-options="{ minimumFractionDigits: 1, maximumFractionDigits: 1 }"
              />
              <p class="text-xs text-muted mt-1">
                {{ t('wizard_goal_weight_in', { unit: userStore.weightUnitLabel }) }}
              </p>
            </div>
          </div>
          <div>
            <label class="flex items-center gap-2 text-sm font-medium mb-2">
              <UIcon name="i-ph-calendar-blank-bold" class="w-4 h-4 text-muted" />
              {{ t('wizard_target_date') }}
            </label>
            <UInput
              v-model="form.targetDate"
              :aria-label="t('wizard_target_date')"
              type="date"
              size="lg"
            />
            <p class="text-xs text-muted mt-1">{{ t('wizard_target_date_hint') }}</p>
          </div>
        </template>

        <!-- Event Fields -->
        <template v-if="selectedType === 'EVENT'">
          <div>
            <label class="flex items-center gap-2 text-sm font-medium mb-2">
              <UIcon name="i-ph-calendar-blank-bold" class="w-4 h-4 text-muted" />
              {{ t('wizard_event_date') }}
            </label>
            <UInput
              v-model="form.eventDate"
              :aria-label="t('wizard_event_date')"
              type="date"
              size="lg"
            />
            <p class="text-xs text-muted mt-1">{{ t('wizard_event_date_hint') }}</p>
          </div>
          <div>
            <label class="flex items-center gap-2 text-sm font-medium mb-2">
              <UIcon name="i-ph-trophy-bold" class="w-4 h-4 text-muted" />
              {{ t('wizard_event_type') }}
            </label>
            <USelect
              v-model="form.eventType"
              :aria-label="t('wizard_event_type')"
              :items="eventTypeItems"
              size="lg"
              :ui="{ content: 'min-w-[200px]' }"
            />
            <p class="text-xs text-muted mt-1">{{ t('wizard_event_type_hint') }}</p>
          </div>
        </template>

        <!-- Performance Fields -->
        <template v-if="selectedType === 'PERFORMANCE'">
          <div>
            <label class="flex items-center gap-2 text-sm font-medium mb-2">
              <UIcon name="i-ph-chart-bar-bold" class="w-4 h-4 text-muted" />
              {{ t('wizard_metric') }}
            </label>
            <USelect
              v-model="form.metric"
              :aria-label="t('wizard_metric')"
              :items="metricItems"
              size="lg"
              :ui="{ content: 'min-w-[250px]' }"
            />
            <p class="text-xs text-muted mt-1">{{ t('wizard_metric_hint') }}</p>
          </div>
          <div class="grid grid-cols-2 gap-4">
            <div>
              <label class="text-sm font-medium mb-2 block">{{ t('wizard_current_value') }}</label>
              <UInputNumber
                v-model="form.startValue"
                :aria-label="t('wizard_current_value')"
                placeholder="250"
                size="lg"
                :min="0"
              />
            </div>
            <div>
              <label class="text-sm font-medium mb-2 block">{{ t('wizard_target_value') }}</label>
              <UInputNumber
                v-model="form.targetValue"
                :aria-label="t('wizard_target_value')"
                placeholder="260"
                size="lg"
                :min="0"
              />
            </div>
          </div>
        </template>

        <!-- Consistency Fields -->
        <template v-if="selectedType === 'CONSISTENCY'">
          <div>
            <label class="text-sm font-medium mb-2 block">{{ t('wizard_weekly_target') }}</label>
            <div class="flex gap-3">
              <UInputNumber
                v-model="form.targetValue"
                :aria-label="t('wizard_weekly_target')"
                class="flex-1"
                placeholder="10"
                size="lg"
                :min="0"
              />
              <USelect
                v-model="form.metric"
                :aria-label="$t({ key: 'unit', ns: 'a11y' })"
                :items="unitItems"
                size="lg"
                class="w-40"
                :ui="{ content: 'min-w-[150px]' }"
              />
            </div>
            <p class="text-xs text-muted mt-1">{{ t('wizard_weekly_hint') }}</p>
          </div>
        </template>

        <div>
          <label class="text-sm font-medium mb-3 block">{{ t('wizard_priority') }}</label>
          <div class="flex flex-col gap-2">
            <button
              :aria-pressed="form.priority === 'HIGH'"
              type="button"
              class="flex items-center gap-3 p-3 rounded-lg border-2 transition-all text-left"
              :class="
                form.priority === 'HIGH'
                  ? 'border-error bg-error/5'
                  : 'border-default hover:border-error/50'
              "
              @click="
                () => {
                  form.priority = 'HIGH'
                }
              "
            >
              <span class="text-error font-semibold">{{ t('wizard_priority_high') }}</span>
              <span class="text-sm text-muted">{{ t('wizard_priority_high_hint') }}</span>
            </button>
            <button
              :aria-pressed="form.priority === 'MEDIUM'"
              type="button"
              class="flex items-center gap-3 p-3 rounded-lg border-2 transition-all text-left"
              :class="
                form.priority === 'MEDIUM'
                  ? 'border-warning bg-warning/5'
                  : 'border-default hover:border-warning/50'
              "
              @click="
                () => {
                  form.priority = 'MEDIUM'
                }
              "
            >
              <span class="text-warning font-semibold">{{ t('wizard_priority_medium') }}</span>
              <span class="text-sm text-muted">{{ t('wizard_priority_medium_hint') }}</span>
            </button>
            <button
              :aria-pressed="form.priority === 'LOW'"
              type="button"
              class="flex items-center gap-3 p-3 rounded-lg border-2 transition-all text-left"
              :class="
                form.priority === 'LOW'
                  ? 'border-success bg-success/5'
                  : 'border-default hover:border-success/50'
              "
              @click="
                () => {
                  form.priority = 'LOW'
                }
              "
            >
              <span class="text-success font-semibold">{{ t('wizard_priority_low') }}</span>
              <span class="text-sm text-muted">{{ t('wizard_priority_low_hint') }}</span>
            </button>
          </div>
        </div>

        <div>
          <label class="text-sm font-medium mb-2 block">{{ t('wizard_description') }}</label>
          <UTextarea
            v-model="form.description"
            :aria-label="t('wizard_description')"
            :rows="3"
            :placeholder="t('wizard_description_placeholder')"
            size="lg"
          />
          <p class="text-xs text-muted mt-1">{{ t('wizard_description_hint') }}</p>
        </div>

        <div class="pt-6 flex justify-end">
          <UButton
            size="xl"
            color="primary"
            :loading="saving"
            icon="i-ph-check-bold"
            class="px-8"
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
  import { eventTypeLabel } from '~/utils/event-labels'
  import { LBS_TO_KG } from '~/utils/metrics'

  const props = defineProps<{
    goal?: any
  }>()

  const emit = defineEmits(['close', 'created', 'updated'])
  const { formatDate, getUserLocalDate, getUserDateFromLocal, timezone } = useFormat()
  const userStore = useUserStore()
  const { t } = useTranslate('goals')
  const { t: tEvents } = useTranslate('events')

  const eventTypeItems = computed(() =>
    [
      'Race',
      'Gran Fondo',
      'Time Trial',
      'Triathlon',
      'Running Race',
      'Social Ride',
      'Cyclotour',
      'Other'
    ].map((value) => ({ label: eventTypeLabel(tEvents.value, value), value }))
  )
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
  const saving = ref(false)
  const generatingSuggestion = ref(false)

  const aiSuggestionAvailable = computed(() => {
    // Placeholder logic - we can check if we have enough data
    return true
  })

  const selectedTypeLabel = computed(() => {
    return goalTypes.value.find((type) => type.id === selectedType.value)?.label || ''
  })

  const form = reactive<{
    title: string
    description: string
    priority: string
    startValue: number | undefined
    targetValue: number | undefined
    currentValue: number | undefined
    targetDate: string | undefined
    eventDate: string | undefined
    eventType: string
    metric: string
  }>({
    title: '',
    description: '',
    priority: 'MEDIUM',
    startValue: undefined,
    targetValue: undefined,
    currentValue: undefined,
    targetDate: undefined,
    eventDate: undefined,
    eventType: 'Race',
    metric: ''
  })

  // Initialize form with existing goal data in edit mode
  watchEffect(() => {
    if (props.goal) {
      selectedType.value = props.goal.type
      form.title = props.goal.title || ''
      form.description = props.goal.description || ''
      form.priority = props.goal.priority || 'MEDIUM'

      // Database stores weight in KG, convert for display if needed
      if (props.goal.type === 'BODY_COMPOSITION' && userStore.profile?.weightUnits === 'Pounds') {
        form.startValue = props.goal.startValue ? props.goal.startValue / LBS_TO_KG : undefined
        form.targetValue = props.goal.targetValue ? props.goal.targetValue / LBS_TO_KG : undefined
        form.currentValue = props.goal.currentValue
          ? props.goal.currentValue / LBS_TO_KG
          : undefined
      } else {
        form.startValue = props.goal.startValue
        form.targetValue = props.goal.targetValue
        form.currentValue = props.goal.currentValue
      }

      form.targetDate = props.goal.targetDate
        ? formatStoredDay(props.goal.targetDate, timezone.value, 'yyyy-MM-dd')
        : undefined
      form.eventDate = props.goal.eventDate
        ? formatStoredDay(props.goal.eventDate, timezone.value, 'yyyy-MM-dd')
        : undefined
      form.eventType = props.goal.eventType || 'Race'
      form.metric = props.goal.metric || ''
      step.value = 2
    }
  })

  const goalTypes = computed(() => [
    {
      id: 'BODY_COMPOSITION',
      label: t.value('type_body_composition'),
      description: t.value('type_body_composition_desc'),
      icon: 'i-ph-scales-bold',
      color: 'bg-elevated text-info'
    },
    {
      id: 'EVENT',
      label: t.value('type_event'),
      description: t.value('type_event_desc'),
      icon: 'i-ph-calendar-blank-bold',
      color: 'bg-elevated text-muted'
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

  function selectType(id: string) {
    selectedType.value = id
    step.value = 2

    // Set defaults based on type
    if (id === 'BODY_COMPOSITION') {
      form.metric = 'weight_kg'
      form.title = t.value('wizard_default_weight_title', { unit: userStore.weightUnitLabel })
    } else if (id === 'EVENT') {
      form.metric = 'event_date'
      form.title = t.value('wizard_default_event_title')
    } else if (id === 'PERFORMANCE') {
      form.metric = 'FTP (Watts)'
      form.title = t.value('wizard_default_ftp_title')
    } else if (id === 'CONSISTENCY') {
      form.metric = 'Hours'
      form.title = t.value('wizard_default_consistency_title')
    }
  }

  async function generateAiSuggestion() {
    generatingSuggestion.value = true
    // Mock AI suggestion for now
    setTimeout(() => {
      if (selectedType.value === 'BODY_COMPOSITION') {
        form.title = t.value('wizard_suggestion_weight_title', { unit: userStore.weightUnitLabel })
        form.startValue = 99
        form.targetValue = 96
        // Set date 8 weeks from now relative to user local day
        const d = getUserLocalDate()
        d.setDate(d.getDate() + 56)
        form.targetDate = d.toISOString().split('T')[0]
        form.description = t.value('wizard_suggestion_weight_desc')
      } else if (selectedType.value === 'PERFORMANCE') {
        form.title = t.value('wizard_suggestion_ftp_title')
        form.metric = 'FTP (Watts)'
        form.startValue = 250
        form.targetValue = 260
        form.description = t.value('wizard_suggestion_ftp_desc')
      }
      generatingSuggestion.value = false
    }, 1000)
  }

  async function saveGoal() {
    saving.value = true
    try {
      const payload: any = {
        type: selectedType.value,
        ...form
      }

      // Convert local dates to absolute UTC ISO strings
      if (form.targetDate) {
        payload.targetDate = getUserDateFromLocal(form.targetDate, '23:59:59').toISOString()
      }
      if (form.eventDate) {
        payload.eventDate = getUserDateFromLocal(form.eventDate, '00:00:00').toISOString()
      }

      // Convert to numbers and standardize to KG if needed
      if (payload.startValue) payload.startValue = Number(payload.startValue)
      if (payload.targetValue) payload.targetValue = Number(payload.targetValue)
      if (payload.currentValue) payload.currentValue = Number(payload.currentValue)
      else if (payload.startValue) payload.currentValue = payload.startValue

      if (
        selectedType.value === 'BODY_COMPOSITION' &&
        userStore.profile?.weightUnits === 'Pounds'
      ) {
        if (payload.startValue) payload.startValue = payload.startValue * LBS_TO_KG
        if (payload.targetValue) payload.targetValue = payload.targetValue * LBS_TO_KG
        if (payload.currentValue) payload.currentValue = payload.currentValue * LBS_TO_KG
      }

      if (isEditMode.value && props.goal) {
        // Update existing goal
        await $fetch<any, string & {}>(`/api/goals/${props.goal.id}`, {
          method: 'PATCH',
          body: payload
        })
        emit('updated')
      } else {
        // Create new goal
        await $fetch<any, string & {}>('/api/goals', {
          method: 'POST',
          body: payload
        })
        emit('created')
      }

      emit('close')
    } catch (error) {
      console.error(error)
    } finally {
      saving.value = false
    }
  }
</script>
