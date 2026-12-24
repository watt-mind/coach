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

      <div v-else class="space-y-2">
        <div
          v-for="(step, index) in localTemplate.structuredWorkout.steps"
          :key="index"
          class="flex items-center gap-2 bg-default p-3 rounded-lg border border-default group"
        >
          <div class="flex-none text-2xs font-semibold text-muted w-4">
            {{ Number(index) + 1 }}
          </div>

          <div class="flex-1 grid grid-cols-1 sm:grid-cols-4 gap-2">
            <UInput
              v-model="step.name"
              :aria-label="`${Number(index) + 1}. ${t('template_step_name')}`"
              :placeholder="t('template_step_name')"
              size="xs"
              class="sm:col-span-1"
            />

            <div class="flex items-center gap-1 sm:col-span-1">
              <UInput
                v-model.number="step.duration"
                :aria-label="`${step.name || Number(index) + 1}: ${$t({ key: 'detail_duration_minutes', ns: 'planned-workout' })}`"
                type="number"
                size="xs"
                class="w-16"
              />
              <span class="text-xs text-muted font-medium">min</span>
            </div>

            <div class="flex items-center gap-1 sm:col-span-1">
              <UInput
                v-model.number="step.intensity"
                :aria-label="`${step.name || Number(index) + 1}: ${$t({ key: 'detail_intensity', ns: 'planned-workout' })} (% FTP)`"
                type="number"
                size="xs"
                class="w-16"
              />
              <span class="text-xs text-muted font-medium">% FTP</span>
            </div>

            <div class="flex items-center gap-1 sm:col-span-1">
              <USelect
                v-model="step.type"
                :aria-label="`${step.name || Number(index) + 1}: ${$t({ key: 'step_type', ns: 'a11y' })}`"
                :items="stepTypeOptions"
                size="xs"
              />
            </div>
          </div>

          <UButton
            :aria-label="$t({ key: 'a11y_delete', ns: 'common' })"
            color="error"
            variant="ghost"
            icon="i-ph-trash-bold"
            size="xs"
            class="opacity-0 group-hover:opacity-100 transition-opacity"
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
    { label: t.value('template_step_work'), value: 'WORK' },
    { label: t.value('template_step_rest'), value: 'REST' },
    { label: t.value('template_step_warmup'), value: 'WARMUP' },
    { label: t.value('template_step_cooldown'), value: 'COOLDOWN' }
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

  function addStep() {
    if (!localTemplate.value.structuredWorkout) {
      localTemplate.value.structuredWorkout = { steps: [] }
    }
    localTemplate.value.structuredWorkout.steps.push({
      name: 'Interval',
      duration: 10,
      intensity: 80,
      type: 'WORK'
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
