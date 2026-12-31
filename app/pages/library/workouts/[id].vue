<template>
  <UDashboardPanel id="workout-template-details">
    <template #header>
      <UDashboardNavbar :ui="{ title: 'hidden!' }">
        <template #leading>
          <UiBackButton to="/library/workouts" history />
        </template>
        <template #right>
          <TriggerMonitorButton />

          <UButton
            v-if="template"
            color="neutral"
            variant="outline"
            size="sm"
            icon="i-ph-note-pencil-bold"
            @click="
              () => {
                isEditorOpen = true
              }
            "
          >
            {{ t('workout_edit_details') }}
          </UButton>

          <UButton
            v-if="template"
            :aria-label="t('workout_chat')"
            icon="i-ph-chat-circle-dots-bold"
            color="primary"
            variant="solid"
            size="sm"
            @click="
              () => {
                void chatAboutWorkout()
              }
            "
          >
            <span class="hidden sm:inline">{{ t('workout_chat') }}</span>
          </UButton>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="max-w-5xl mx-auto w-full space-y-4 sm:space-y-8">
        <!-- Loading State -->
        <div v-if="loading" class="space-y-6">
          <UCard :ui="{ root: 'rounded-xl shadow-none' }">
            <div class="flex items-center justify-between mb-4">
              <div class="space-y-2">
                <USkeleton class="h-8 w-64" />
                <USkeleton class="h-4 w-48" />
              </div>
            </div>
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-6">
              <USkeleton v-for="i in 4" :key="i" class="h-16 w-full rounded-lg" />
            </div>
          </UCard>
          <USkeleton class="h-64 w-full rounded-xl" />
        </div>

        <!-- Template Content -->
        <template v-else-if="template">
          <WorkoutTemplatePreview
            :template="template"
            :user-ftp="userFtp"
            :sport-settings="sportSettings"
            :loading="loading"
            :generating="generating"
            :allow-edit="true"
            page-title
            @save="handleSaveStructure"
            @adjust="openAdjustModal"
            @regenerate="generateStructure"
            @view="openViewModal"
          />

          <!-- Execution Plan Extension (if structure is missing, the preview component shows a placeholder, but we still want the button on full page) -->
          <div v-if="!template.structuredWorkout" class="flex justify-center">
            <UButton
              size="sm"
              color="primary"
              variant="solid"
              :loading="generating"
              :disabled="generating"
              @click="
                () => {
                  void generateStructure()
                }
              "
            >
              {{ generating ? t('workout_generating') : t('workout_build_ai') }}
            </UButton>
          </div>
        </template>

        <!-- Error State -->
        <div v-else class="text-center py-20">
          <UIcon name="i-ph-warning-circle-bold" class="w-16 h-16 text-error mx-auto mb-4" />
          <h2 class="text-base font-semibold text-highlighted mb-2">
            {{
              loadError?.statusCode === 403
                ? t('workout_access_denied')
                : loadError?.statusCode === 404
                  ? t('workout_not_found')
                  : loadError
                    ? t('workout_load_failed')
                    : t('workout_not_found')
            }}
          </h2>
          <p class="text-muted mb-4">
            {{
              loadError?.statusCode === 403
                ? t('workout_no_permission')
                : loadError?.statusCode === 404
                  ? t('workout_missing')
                  : loadError?.message || t('workout_load_error')
            }}
          </p>
          <div class="flex items-center justify-center gap-3">
            <UButton
              v-if="loadError && loadError.statusCode !== 404"
              color="primary"
              @click="
                () => {
                  void fetchTemplate()
                }
              "
            >
              {{ t('workout_retry') }}
            </UButton>
            <UButton
              color="neutral"
              variant="outline"
              @click="
                () => {
                  void goBack()
                }
              "
              >{{ t('workout_go_back') }}</UButton
            >
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>

  <!-- Editor Modal -->
  <UiSaveModal
    v-model:open="isEditorOpen"
    :saving="savingTemplate"
    :title="t('workout_edit_modal_title')"
  >
    <template #body>
      <div>
        <WorkoutTemplateEditor
          v-model:saving="savingTemplate"
          :template="template"
          :owner-scope="template?.ownerScope"
          @save="onTemplateSaved"
          @cancel="isEditorOpen = false"
        />
      </div>
    </template>
  </UiSaveModal>

  <!-- Technical View Modal -->
  <WorkoutTechnicalViewModal
    v-if="showViewModal"
    :workout="template"
    @update:open="showViewModal = $event"
  />

  <WorkoutTemplatePreviewModal
    v-if="template"
    v-model:template-id="previewTemplateId"
    :template-owner-scope="template?.ownerScope"
  />

  <UModal
    v-model:open="showAdjustModal"
    :title="t('workout_adjust_title')"
    :description="t('workout_adjust_desc')"
  >
    <template #body>
      <div class="flex flex-col gap-5">
        <div>
          <label class="block text-sm font-medium mb-1.5 text-default">
            {{ t('workout_duration_minutes') }}
          </label>
          <UInput
            v-model.number="adjustForm.durationMinutes"
            :aria-label="t('workout_duration_minutes')"
            type="number"
            min="1"
            class="w-full"
          />
        </div>

        <div>
          <label class="block text-sm font-medium mb-1.5 text-default">
            {{ t('workout_intensity') }}
          </label>
          <USelect
            v-model="adjustForm.intensity"
            :aria-label="t('workout_intensity')"
            :items="intensityOptions"
            class="w-full"
          />
        </div>

        <div>
          <label class="block text-sm font-medium mb-1.5 text-default">
            {{ t('workout_what_change') }}
          </label>
          <UTextarea
            v-model="adjustForm.feedback"
            :aria-label="t('workout_what_change')"
            :rows="5"
            class="w-full"
            :placeholder="t('workout_adjust_placeholder')"
          />
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              showAdjustModal = false
            }
          "
          >{{ t('workout_cancel') }}</UButton
        >
        <UButton
          color="primary"
          :loading="adjusting"
          @click="
            () => {
              void submitAdjustment()
            }
          "
        >
          {{ t('workout_adjust_button') }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { GENERATION_FAILURE_STATUSES } from '~/utils/generation-outcome'

  import WorkoutTemplateEditor from '~/components/workouts/WorkoutTemplateEditor.vue'
  import WorkoutTemplatePreview from '~/components/workouts/WorkoutTemplatePreview.vue'
  import WorkoutTemplatePreviewModal from '~/components/workouts/WorkoutTemplatePreviewModal.vue'
  import WorkoutTechnicalViewModal from '~/components/workouts/WorkoutTechnicalViewModal.vue'
  import { plannedWorkoutView } from '~/utils/planned-workout-view'
  import TriggerMonitorButton from '~/components/dashboard/TriggerMonitorButton.vue'

  const { serverError, errorText } = useServerMessage()

  const { t } = useTranslate('library')

  definePageMeta({
    middleware: 'auth'
  })

  const route = useRoute()
  const toast = useToast()

  const loading = usePageLoading(`library-workout:${route.params.id}`)
  const fetchPage = usePageFetch()
  const loadError = ref<{ statusCode?: number; message?: string } | null>(null)
  const template = usePageState<any>(`library-workout:${route.params.id}:template`, () => null)
  useHead({ title: () => template.value?.title || t.value('workout_meta_title') })

  const userFtp = usePageState<number | undefined>(
    `library-workout:${route.params.id}:userFtp`,
    () => undefined
  )
  const userLthr = usePageState<number | undefined>(
    `library-workout:${route.params.id}:userLthr`,
    () => undefined
  )
  const sportSettings = usePageState<any>(
    `library-workout:${route.params.id}:sportSettings`,
    () => null
  )
  const generating = ref(false)
  const adjusting = ref(false)
  const isEditorOpen = ref(false)
  const savingTemplate = ref(false)
  const activeStepsTab = ref<'view' | 'edit'>('view')
  const isPreviewModalOpen = ref(false)
  const showAdjustModal = ref(false)
  const adjustForm = reactive({
    durationMinutes: 60,
    intensity: 'moderate',
    feedback: ''
  })
  const intensityOptions = computed(() => [
    { label: t.value('workout_intensity_recovery'), value: 'recovery' },
    { label: t.value('workout_intensity_easy'), value: 'easy' },
    { label: t.value('workout_intensity_moderate'), value: 'moderate' },
    { label: t.value('workout_intensity_hard'), value: 'hard' },
    { label: t.value('workout_intensity_very_hard'), value: 'very_hard' }
  ])

  // Technical View state
  const showViewModal = ref(false)

  const previewTemplateId = computed({
    get: () => (isPreviewModalOpen.value ? template.value?.id : null),
    set: (val) => {
      isPreviewModalOpen.value = !!val
    }
  })

  const { onTaskCompleted, onTaskFailed } = useUserRunsState({ checkOutput: true })
  const { runs, refresh: refreshRuns } = useUserRuns()

  async function fetchTemplate() {
    loading.value = true
    loadError.value = null
    try {
      const data = await fetchPage(`/api/library/workouts/${route.params.id}`, {
        query: {
          scope: route.query.scope
        }
      })
      template.value = data.template
      userFtp.value = data.userFtp
      userLthr.value = data.userLthr
      sportSettings.value = data.sportSettings
    } catch (error: any) {
      const statusCode = error?.statusCode || error?.status
      if (import.meta.server) throw error
      loadError.value = {
        statusCode,
        message: errorText(error) || t.value('workout_load_template_failed')
      }
      template.value = null
      console.error('Failed to fetch template', error)
    } finally {
      loading.value = false
    }
  }

  function goBack() {
    void goBackOr('/library/workouts')
  }

  function formatDuration(seconds: number | null | undefined) {
    if (!seconds) return '0m'
    const mins = Math.floor(seconds / 60)
    if (mins >= 60) {
      const h = Math.floor(mins / 60)
      const m = mins % 60
      return m > 0 ? `${h}h ${m}m` : `${h}h`
    }
    return `${mins}m`
  }

  async function generateStructure() {
    generating.value = true
    try {
      await $fetch<any, string & {}>(
        `/api/library/workouts/${route.params.id}/generate-structure`,
        {
          method: 'POST',
          query: {
            scope: template.value?.ownerScope || route.query.scope
          }
        }
      )
      toast.add({
        title: t.value('workout_toast_generation_started'),
        description: t.value('workout_toast_building'),
        color: 'success'
      })
    } catch (error: any) {
      generating.value = false
      toast.add({
        title: t.value('workout_toast_generation_failed'),
        description: serverError(error) || t.value('workout_toast_trigger_failed'),
        color: 'error'
      })
    }
  }

  async function handleSaveStructure(payload: any) {
    // The view that was edited decides what the payload holds
    const isStrength =
      plannedWorkoutView(template.value?.type, template.value?.structuredWorkout) === 'strength'
    const structuredWorkout = {
      ...(template.value?.structuredWorkout || {}),
      ...(isStrength
        ? { blocks: payload.blocks, exercises: payload.exercises }
        : { steps: payload })
    }
    try {
      await $fetch<any, string & {}>(`/api/library/workouts/${route.params.id}`, {
        method: 'PATCH',
        query: {
          scope: template.value?.ownerScope || route.query.scope
        },
        body: {
          structuredWorkout,
          expectedUpdatedAt: template.value?.updatedAt,
          ...(isStrength && Number(payload?.durationSec) > 0
            ? { durationSec: Number(payload.durationSec) }
            : {}),
          // An emptied load is sent as such, so that it is calculated again.
          ...(isStrength ? { tss: payload?.tss ?? null } : {})
        }
      })
      toast.add({ title: t.value('workout_toast_updated'), color: 'success' })
      await fetchTemplate()
      activeStepsTab.value = 'view'
    } catch (error: any) {
      toast.add({
        title: t.value('workout_toast_update_failed'),
        description: serverError(error),
        color: 'error'
      })
    }
  }

  function onTemplateSaved() {
    isEditorOpen.value = false
    fetchTemplate()
  }

  function openAdjustModal() {
    adjustForm.feedback = ''
    adjustForm.durationMinutes = Math.max(
      1,
      Math.round(Number(template.value?.durationSec || 3600) / 60)
    )
    const intensity = Number(template.value?.workIntensity || 0.7)
    adjustForm.intensity =
      intensity > 0.9
        ? 'very_hard'
        : intensity > 0.8
          ? 'hard'
          : intensity > 0.6
            ? 'moderate'
            : intensity > 0.4
              ? 'easy'
              : 'recovery'
    showAdjustModal.value = true
  }

  async function submitAdjustment() {
    adjusting.value = true
    try {
      await $fetch<any, string & {}>(`/api/library/workouts/${route.params.id}/adjust`, {
        method: 'POST',
        query: {
          scope: template.value?.ownerScope || route.query.scope
        },
        body: adjustForm
      })
      refreshRuns()
      showAdjustModal.value = false
      toast.add({
        title: t.value('workout_toast_adjust_started'),
        description: t.value('workout_toast_redesigning'),
        color: 'success'
      })
    } catch (error: any) {
      adjusting.value = false
      toast.add({
        title: t.value('workout_toast_adjust_failed'),
        description: serverError(error) || t.value('workout_toast_submit_failed'),
        color: 'error'
      })
    }
  }

  const activeStructureRun = computed(() => {
    const id = route.params.id as string
    return runs.value.find(
      (run) =>
        ['generate-structured-workout', 'adjust-structured-workout'].includes(run.taskIdentifier) &&
        Array.isArray(run.tags) &&
        run.tags.includes(`workout-template:${id}`)
    )
  })

  const structureJobStatusLabel = computed(() => {
    if (!activeStructureRun.value) return null
    return activeStructureRun.value.taskIdentifier === 'adjust-structured-workout'
      ? t.value('workout_adjusting')
      : t.value('workout_generating_running')
  })

  /** The template was edited while the AI worked, so its result was not saved. */
  function showDiscardedToast() {
    toast.add({ title: t.value('workout_toast_edits_kept'), color: 'warning' })
  }

  onTaskCompleted('generate-structured-workout', async (run) => {
    if (Array.isArray(run.tags) && run.tags.includes(`workout-template:${route.params.id}`)) {
      await fetchTemplate()
      generating.value = false
      if (run.resultUnknown) return
      if (run.output?.stale) return showDiscardedToast()
      toast.add({
        title: t.value('workout_toast_ready'),
        description: t.value('workout_toast_ready_desc'),
        color: 'success'
      })
    }
  })

  onTaskCompleted('adjust-structured-workout', async (run) => {
    if (Array.isArray(run.tags) && run.tags.includes(`workout-template:${route.params.id}`)) {
      await fetchTemplate()
      adjusting.value = false
      if (run.resultUnknown) return
      if (run.output?.stale) return showDiscardedToast()
      toast.add({
        title: t.value('workout_toast_updated'),
        description: t.value('workout_toast_adjusted_desc'),
        color: 'success'
      })
    }
  })

  onTaskFailed(
    'generate-structured-workout',
    async (run) => {
      if (!Array.isArray(run.tags) || !run.tags.includes(`workout-template:${route.params.id}`))
        return
      generating.value = false
      if (run.status === 'CANCELED') return
      toast.add({
        title: t.value('workout_toast_generation_failed'),
        description: run.error?.message || t.value('workout_toast_generate_failed_desc'),
        color: 'error'
      })
    },
    { statuses: GENERATION_FAILURE_STATUSES }
  )

  onTaskFailed(
    'adjust-structured-workout',
    async (run) => {
      if (!Array.isArray(run.tags) || !run.tags.includes(`workout-template:${route.params.id}`))
        return
      adjusting.value = false
      if (run.status === 'CANCELED') return
      toast.add({
        title: t.value('workout_toast_adjust_failed'),
        description: run.error?.message || t.value('workout_toast_adjust_failed_desc'),
        color: 'error'
      })
    },
    { statuses: GENERATION_FAILURE_STATUSES }
  )

  function openViewModal() {
    showViewModal.value = true
  }

  function chatAboutWorkout() {
    navigateTo({
      path: '/chat',
      query: { workoutId: template.value.id, isTemplate: 'true' }
    })
  }

  await usePageLoad(`library-workout:${route.params.id}`, fetchTemplate)
</script>
