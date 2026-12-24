<template>
  <div class="space-y-6">
    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
      <UFormField :label="t('template_title_label')">
        <UInput v-model="localTemplate.title" :placeholder="t('template_title_placeholder')" />
      </UFormField>

      <UFormField :label="t('template_type')">
        <USelect v-model="localTemplate.type" :items="typeOptions" />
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

    <USeparator />

    <div class="space-y-4">
      <div class="flex items-center justify-between">
        <h3 class="text-base font-semibold text-primary">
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

          <div class="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1fr)_7rem]">
            <UInput
              v-model="step.name"
              :aria-label="`${Number(index) + 1}. ${t('template_step_name')}`"
              :placeholder="t('template_step_name')"
              size="sm"
              class="w-full max-sm:col-span-2"
            />

            <UInput
              :model-value="stepMinutes(step)"
              :aria-label="`${step.name || Number(index) + 1}: ${$t({ key: 'detail_duration_minutes', ns: 'planned-workout' })}`"
              type="number"
              min="0"
              size="sm"
              @update:model-value="setStepMinutes(step, Number($event))"
            >
              <template #trailing><span class="text-xs text-muted">min</span></template>
            </UInput>

            <UInput
              v-if="stepPercent(step) != null"
              :model-value="stepPercent(step) ?? undefined"
              :aria-label="`${step.name || Number(index) + 1}: ${$t({ key: 'detail_intensity', ns: 'planned-workout' })} (% FTP)`"
              type="number"
              min="0"
              size="sm"
              @update:model-value="setStepPercent(step, Number($event))"
            >
              <template #trailing><span class="text-xs text-muted">% FTP</span></template>
            </UInput>

            <USelect
              v-model="step.type"
              :aria-label="`${step.name || Number(index) + 1}: ${$t({ key: 'step_type', ns: 'a11y' })}`"
              :items="stepTypeOptions"
              size="sm"
              class="w-full"
            />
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

  const { serverError } = useServerMessage()

  const { t } = useTranslate('workout')
  const props = defineProps<{
    template?: any
    ownerScope?: 'athlete' | 'coach'
  }>()

  const emit = defineEmits(['save', 'cancel'])
  const toast = useToast()
  const saving = ref(false)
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

  const STEP_TYPES: Record<string, string> = {
    WORK: 'Active',
    REST: 'Rest',
    WARMUP: 'Warmup',
    COOLDOWN: 'Cooldown'
  }

  // Steps this editor wrote before counted `duration` in minutes and `intensity` in percent. The
  // rest of the app reads seconds and `power.value` as a share of FTP.
  for (const step of localTemplate.value.structuredWorkout?.steps || []) {
    if (STEP_TYPES[step.type]) {
      if (step.durationSeconds == null && step.intensity != null && step.duration != null) {
        setStepMinutes(step, step.duration)
      }
      step.type = STEP_TYPES[step.type]
    }
    if (!step.power && step.intensity > 3) step.power = { value: step.intensity / 100 }
  }

  function stepMinutes(step: any) {
    const seconds = step.durationSeconds ?? step.duration ?? 0
    return Math.round((seconds / 60) * 100) / 100
  }

  function setStepMinutes(step: any, minutes: number) {
    step.durationSeconds = Math.round(Math.max(0, minutes || 0) * 60)
    if (step.duration != null) step.duration = step.durationSeconds
  }

  /** Percent of FTP, or null when the step has another target: a range, watts, heart rate, none. */
  function stepPercent(step: any): number | null {
    const { value, units } = step.power || {}
    if (typeof value !== 'number') return null
    if (units === '%ftp') return Math.round(value)
    return value <= 3 && (!units || units === '%') ? Math.round(value * 100) : null
  }

  function setStepPercent(step: any, percent: number) {
    const value = Math.max(0, percent || 0)
    step.power = { ...step.power, value: step.power?.units === '%ftp' ? value : value / 100 }
  }

  function addStep() {
    if (!localTemplate.value.structuredWorkout) {
      localTemplate.value.structuredWorkout = { steps: [] }
    }
    localTemplate.value.structuredWorkout.steps.push({
      name: 'Interval',
      type: 'Active',
      durationSeconds: 600,
      power: { value: 0.8 }
    })
  }

  function removeStep(index: number) {
    localTemplate.value.structuredWorkout.steps.splice(index, 1)
  }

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

      await $fetch<any, string & {}>(url, {
        method,
        body: {
          ...localTemplate.value,
          ownerScope: activeOwnerScope.value
        }
      })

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
