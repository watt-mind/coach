<template>
  <div class="space-y-6">
    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
      <UFormField :label="t('template_title_label')">
        <UInput v-model="localTemplate.title" :placeholder="t('template_title_placeholder')" />
      </UFormField>

      <UFormField :label="t('template_type')">
        <USelect
          :model-value="localTemplate.type"
          :items="typeOptions"
          @update:model-value="changeType"
        />
      </UFormField>

      <UFormField :label="t('template_category')">
        <UInput
          v-model="localTemplate.category"
          :placeholder="t('template_category_placeholder')"
        />
      </UFormField>

      <UFormField :label="t('template_sport')">
        <USelect v-model="localTemplate.sport" :items="sportOptions" />
      </UFormField>

      <UFormField :label="t('template_folder')">
        <USelect
          v-model="localTemplate.folderId"
          :items="folderOptions"
          :placeholder="t('template_unfiled')"
        />
      </UFormField>
    </div>

    <UFormField :label="t('template_description')">
      <UTextarea
        v-model="localTemplate.description"
        autoresize
        :placeholder="t('template_description_placeholder')"
      />
    </UFormField>

    <USeparator v-if="showIntervals" />

    <div v-if="showIntervals" class="space-y-4">
      <div class="flex items-center justify-between">
        <h3 class="text-base font-semibold text-highlighted">
          {{ t('template_structure') }}
        </h3>
        <UButton
          color="neutral"
          variant="ghost"
          icon="i-ph-plus-bold"
          size="xs"
          @click="
            () => {
              void addStep()
            }
          "
          >{{ t('template_add_step') }}</UButton
        >
      </div>

      <div
        v-if="!localTemplate.structuredWorkout?.steps?.length"
        class="text-center py-8 bg-muted rounded-lg border border-dashed border-default"
      >
        <p class="text-xs text-muted">{{ t('template_no_steps') }}</p>
      </div>

      <div v-else class="divide-y divide-default">
        <div
          v-for="(step, index) in localTemplate.structuredWorkout.steps"
          :key="index"
          class="flex items-start gap-2 py-3 first:pt-0"
        >
          <div class="w-5 flex-none pt-1.5 text-xs font-semibold tabular-nums text-muted">
            {{ Number(index) + 1 }}
          </div>

          <div class="grid flex-1 grid-cols-2 gap-2">
            <UInput
              v-model="step.name"
              :aria-label="`${Number(index) + 1}. ${t('template_step_name')}`"
              :placeholder="t('template_step_name')"
              size="sm"
            />

            <USelect
              v-model="step.type"
              :aria-label="`${stepLabel(step, index)}: ${$t({ key: 'step_type', ns: 'a11y' })}`"
              :items="stepTypeOptions"
              size="sm"
              class="w-full"
            />

            <template v-if="!step.steps?.length">
              <UInput
                :model-value="stepMinutes(step) || (step.distance ? undefined : 0)"
                :aria-label="`${stepLabel(step, index)}: ${tp('detail_duration_minutes')}`"
                type="number"
                min="0"
                size="sm"
                @update:model-value="setStepMinutes(step, Number($event))"
              >
                <template #trailing><span class="text-xs text-muted">min</span></template>
              </UInput>

              <UInput
                v-if="plansByDistance(localTemplate.type)"
                :model-value="step.distance"
                :aria-label="`${stepLabel(step, index)}: ${t('editor_distance')} (m)`"
                :placeholder="t('editor_distance')"
                type="number"
                min="1"
                size="sm"
                @update:model-value="setStepDistance(step, Number($event))"
              >
                <template #trailing><span class="text-xs text-muted">m</span></template>
              </UInput>

              <USelect
                v-if="metricOptions(step).length > 1"
                :model-value="stepMetric(step) ?? 'none'"
                :aria-label="`${stepLabel(step, index)}: ${t('template_step_target')}`"
                :items="metricOptions(step)"
                size="sm"
                class="w-full"
                @update:model-value="changeMetric(step, $event)"
              />

              <div v-if="stepPercents(step)" class="flex items-center gap-2">
                <UInput
                  v-for="edge in percentEdges(step)"
                  :key="edge"
                  :model-value="stepPercents(step)![edge === 'end' ? 'end' : 'start']"
                  :aria-label="percentName(step, index, edge)"
                  type="number"
                  min="0"
                  max="300"
                  size="sm"
                  class="min-w-0 flex-1"
                  @update:model-value="setStepPercent(step, Number($event), edge)"
                >
                  <template #trailing>
                    <span class="text-xs text-muted">{{ percentLabel(step) }}</span>
                  </template>
                </UInput>
              </div>
              <p v-else-if="targetText(step)" class="self-center text-sm text-muted">
                {{ targetText(step) }}
              </p>
            </template>
          </div>

          <UButton
            :aria-label="$t({ key: 'a11y_delete', ns: 'common' })"
            color="neutral"
            variant="ghost"
            icon="i-ph-trash-bold"
            size="xs"
            class="text-muted"
            @click="
              () => {
                removeStep(Number(index))
              }
            "
          />
        </div>
      </div>
    </div>

    <div class="flex justify-end gap-3 pt-4 border-t border-default">
      <UButton
        color="neutral"
        variant="outline"
        @click="
          () => {
            void $emit('cancel')
          }
        "
        >{{ t('template_cancel') }}</UButton
      >
      <UButton
        color="primary"
        :loading="saving"
        @click="
          () => {
            void saveTemplate()
          }
        "
        >{{ t('template_save') }}</UButton
      >
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { getSportSettingsForActivity } from '~/utils/sportSettings'
  import { enteredTargetText } from '~/utils/step-pace'
  import {
    convertOldTemplateSteps,
    createStepsConverter,
    newTemplateStep,
    percentLabel,
    plansByDistance,
    setStepDistance,
    setStepMetric,
    setStepMinutes,
    setStepPercent,
    sportOfType,
    stepMetric,
    stepMinutes,
    stepPercents,
    templateMetrics
  } from '~/utils/template-steps'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('workout')
  const { t: tp } = useTranslate('planned-workout')
  const { t: ta } = useTranslate('a11y')
  const userStore = useUserStore()
  const props = defineProps<{
    template?: any
    ownerScope?: 'athlete' | 'coach'
  }>()

  const emit = defineEmits(['save', 'cancel'])
  const toast = useToast()
  const saving = defineModel<boolean>('saving', { default: false })
  const activeOwnerScope = computed(
    () => props.template?.ownerScope || props.ownerScope || 'athlete'
  )
  const { flat, ensureFoldersLoaded } = useWorkoutTemplateFolders('editor', {
    librarySource: activeOwnerScope
  })

  const typeOptions = computed(() => [
    { label: t.value('editor_type_ride'), value: 'Ride' },
    { label: t.value('editor_type_virtual_ride'), value: 'VirtualRide' },
    { label: t.value('editor_type_run'), value: 'Run' },
    { label: t.value('editor_type_swim'), value: 'Swim' },
    { label: t.value('editor_type_strength'), value: 'WeightTraining' },
    { label: t.value('editor_type_hike'), value: 'Hike' },
    { label: t.value('editor_type_walk'), value: 'Walk' }
  ])
  const sportOptions = computed(() => [
    { label: t.value('template_sport_cycling'), value: 'Cycling' },
    { label: t.value('template_sport_running'), value: 'Running' },
    { label: t.value('template_sport_swimming'), value: 'Swimming' },
    { label: t.value('template_sport_strength'), value: 'Strength' }
  ])
  const stepTypeOptions = computed(() => [
    { label: t.value('template_step_work'), value: 'Active' },
    { label: t.value('template_step_rest'), value: 'Rest' },
    { label: t.value('template_step_warmup'), value: 'Warmup' },
    { label: t.value('template_step_cooldown'), value: 'Cooldown' }
  ])

  const localTemplate = ref(
    props.template
      ? JSON.parse(JSON.stringify(props.template))
      : {
          title: '',
          description: '',
          type: 'Ride',
          sport: 'Cycling',
          folderId: null,
          category: '',
          structuredWorkout: {
            steps: []
          },
          ownerScope: props.ownerScope || 'athlete'
        }
  )

  const folderOptions = computed(() => [
    { label: t.value('template_unfiled'), value: null },
    ...flat.value.map((folder) => ({
      label: folder.name,
      value: folder.id
    }))
  ])

  onMounted(() => {
    void ensureFoldersLoaded()
  })

  const version = props.template?.updatedAt
  convertOldTemplateSteps(localTemplate.value.structuredWorkout?.steps)

  const initial = JSON.parse(JSON.stringify(localTemplate.value))
  const showIntervals = computed(
    () =>
      sportOfType(localTemplate.value.type) !== 'Strength' &&
      !localTemplate.value.structuredWorkout?.blocks?.length &&
      !localTemplate.value.structuredWorkout?.exercises?.length
  )
  function addStep() {
    if (!localTemplate.value.structuredWorkout) {
      localTemplate.value.structuredWorkout = { steps: [] }
    }
    localTemplate.value.structuredWorkout.steps ??= []
    const { type } = localTemplate.value
    localTemplate.value.structuredWorkout.steps.push(
      newTemplateStep(t.value('template_step_default_name'), type, thresholdsFor(type))
    )
  }

  /** A coach plans for athletes with thresholds of their own, so that every target is on offer. */
  const thresholdsFor = (type: string) =>
    activeOwnerScope.value === 'coach' || !userStore.profile
      ? undefined
      : getSportSettingsForActivity(userStore.profile.sportSettings || [], type)

  const convertSteps = createStepsConverter()

  function changeType(type: string) {
    const { type: previous, structuredWorkout } = localTemplate.value
    const toStrength = sportOfType(type) === 'Strength'
    if (structuredWorkout && toStrength !== (sportOfType(previous) === 'Strength')) {
      // Exercises and intervals cannot be turned into each other.
      const dropped = toStrength ? ['steps'] : ['blocks', 'exercises']
      if (dropped.some((key) => structuredWorkout[key]?.length)) {
        if (!window.confirm(t.value('template_confirm_drop_structure'))) return
      }
      for (const key of dropped) Reflect.deleteProperty(structuredWorkout, key)
      // An older strength template can have steps, which stay.
      if (!toStrength) {
        structuredWorkout.steps =
          convertSteps(structuredWorkout.steps, previous, type, thresholdsFor) ?? []
      }
    } else if (structuredWorkout) {
      structuredWorkout.steps = convertSteps(structuredWorkout.steps, previous, type, thresholdsFor)
    }
    localTemplate.value.type = type
    localTemplate.value.sport = sportOfType(type)
  }

  const stepLabel = (step: any, index: string | number) => step.name || Number(index) + 1

  const METRIC_LABELS = {
    power: 'steps_metric_power_ftp',
    hr: 'steps_metric_hr_lthr',
    pace: 'steps_metric_pace_threshold'
  } as const

  /** The targets of the sport, and the one a step has already. */
  function metricOptions(step: any) {
    const current = stepMetric(step)
    const metrics = new Set(
      templateMetrics(localTemplate.value.type, thresholdsFor(localTemplate.value.type))
    )
    if (current) metrics.add(current)
    return [
      ...[...metrics].map((metric) => ({ label: tp.value(METRIC_LABELS[metric]), value: metric })),
      { label: t.value('template_step_no_target'), value: 'none' }
    ]
  }

  function changeMetric(step: any, metric: string) {
    setStepMetric(
      step,
      metric === 'power' || metric === 'hr' || metric === 'pace' ? metric : null,
      thresholdsFor(localTemplate.value.type)
    )
  }

  /** A single value has one input, a range one for each end. */
  function percentEdges(step: any) {
    const percents = stepPercents(step)
    return percents && percents.start !== percents.end
      ? (['start', 'end'] as const)
      : (['both'] as const)
  }

  function percentName(step: any, index: string | number, edge: 'both' | 'start' | 'end') {
    const names = {
      both: tp.value('detail_intensity'),
      start: ta.value('intensity_start'),
      end: ta.value('intensity_end')
    }
    return `${stepLabel(step, index)}: ${names[edge]} (${percentLabel(step)})`
  }

  /** A target in watts, beats or a pace, which has no percent to edit. */
  const targetText = (step: any) =>
    enteredTargetText(step, {
      workoutType: localTemplate.value.type,
      distanceUnits: userStore.profile?.distanceUnits,
      paceLabel: tp.value('steps_metric_upper_pace')
    })

  function removeStep(index: number) {
    localTemplate.value.structuredWorkout.steps.splice(index, 1)
  }

  const createTemplateOnce = createRepeatable()

  async function saveTemplate() {
    if (!localTemplate.value.title) {
      toast.add({ title: t.value('template_title_required'), color: 'error' })
      return
    }

    saving.value = true
    try {
      const isNew = !localTemplate.value.id
      const url = isNew
        ? '/api/library/workouts'
        : `/api/library/workouts/${localTemplate.value.id}`
      const method = isNew ? 'POST' : 'PATCH'

      const body = {
        ...(isNew
          ? localTemplate.value
          : {
              ...Object.fromEntries(
                Object.entries(localTemplate.value).filter(
                  ([key, value]) => JSON.stringify(initial[key]) !== JSON.stringify(value)
                )
              ),
              expectedUpdatedAt: version
            }),
        ownerScope: activeOwnerScope.value
      }
      const send = (creationId?: string) =>
        $fetch<any, string & {}>(url, { method, timeout: 60_000, body: { ...body, creationId } })
      await (isNew ? createTemplateOnce(JSON.stringify(body), send) : send())

      toast.add({
        title: t.value(isNew ? 'template_created' : 'template_updated'),
        color: 'success'
      })
      emit('save')
    } catch (error: any) {
      toast.add({
        title: t.value('template_save_failed'),
        description: serverError(error) || t.value('template_unknown_error'),
        color: 'error'
      })
    } finally {
      saving.value = false
    }
  }
</script>
