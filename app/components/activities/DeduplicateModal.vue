<template>
  <UModal
    v-model:open="isOpen"
    :title="t('dedup_title')"
    :ui="{ content: 'sm:max-w-2xl' }"
    :dismissible="!submitting"
    :close="!submitting"
    :description="t('dedup_desc')"
  >
    <template #body>
      <div class="space-y-4">
        <!-- Idle / Initial State -->
        <div v-if="state === 'idle'" class="text-center py-4">
          <UIcon name="i-ph-copy-bold" class="w-12 h-12 mx-auto text-dimmed mb-2" />
          <p class="text-toned">
            {{ t('dedup_intro') }}
          </p>
        </div>

        <!-- Scanning / Processing State -->
        <div v-else-if="state === 'scanning' || state === 'processing'" class="text-center py-8">
          <UIcon
            name="i-ph-circle-notch-bold"
            class="w-10 h-10 mx-auto animate-spin text-muted mb-3"
          />
          <h3 class="text-base font-semibold text-highlighted mb-1">
            {{ state === 'scanning' ? t('dedup_scanning') : t('dedup_merging') }}
          </h3>
          <p class="text-sm text-muted">
            {{ t('dedup_wait') }}
          </p>
        </div>

        <!-- Review State -->
        <div v-else-if="state === 'review'" class="space-y-4">
          <div v-if="duplicateGroups.length === 0" class="text-center py-6">
            <UIcon name="i-ph-check-circle-bold" class="w-12 h-12 mx-auto text-success mb-2" />
            <p class="font-semibold text-highlighted">{{ t('dedup_none_title') }}</p>
            <p class="text-sm text-muted">{{ t('dedup_none_desc') }}</p>
          </div>

          <div v-else class="space-y-4 max-h-[60vh] overflow-y-auto pr-2">
            <div class="flex items-center justify-between">
              <p class="text-sm text-toned">
                <template
                  v-for="(part, index) in markedParts(
                    t('dedup_found', { count: duplicateGroups.length })
                  )"
                  :key="index"
                >
                  <strong v-if="index % 2">{{ part }}</strong>
                  <template v-else>{{ part }}</template>
                </template>
              </p>
              <div class="flex items-center gap-2">
                <UCheckbox v-model="allSelected" :label="t('dedup_select_all')" />
              </div>
            </div>

            <div
              v-for="(group, idx) in duplicateGroups"
              :key="idx"
              class="border rounded-lg p-3 bg-muted transition-colors"
              :class="{
                'ring-2 ring-primary/25 bg-primary/10': selectedGroups.has(group.bestWorkout.id)
              }"
            >
              <div class="flex items-center justify-between mb-2">
                <div class="text-xs font-medium text-muted">
                  <span>{{ t('dedup_group') }} {{ idx + 1 }}</span>
                  <span v-if="group.originalGroup.uncertain" class="ms-2 text-warning">{{
                    t('dedup_check_before_merging')
                  }}</span>
                  <span class="mx-1">•</span>
                  <span>{{
                    formatLocalizedDate(group.bestWorkout.date, {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                      timeZone: timezone
                    })
                  }}</span>
                </div>
                <UCheckbox
                  :aria-label="`${t('dedup_group')} ${idx + 1}`"
                  :model-value="selectedGroups.has(group.bestWorkout.id)"
                  @update:model-value="toggleSelection(group.bestWorkout.id)"
                />
              </div>

              <!-- Best Workout -->
              <div
                class="mb-3"
                :class="{ 'opacity-50 grayscale': !selectedGroups.has(group.bestWorkout.id) }"
              >
                <div class="text-xs text-success font-semibold mb-1 flex items-center gap-1">
                  <UIcon name="i-ph-star-bold" class="w-3 h-3" />
                  {{ t('dedup_keeping') }}
                </div>
                <div class="flex items-center justify-between gap-4">
                  <div class="flex items-center gap-2 flex-1 min-w-0">
                    <UiSportIcon :type="group.bestWorkout.type" size="sm" />
                    <div class="flex-1 min-w-0">
                      <div class="flex items-center justify-between gap-2 mb-0.5">
                        <div class="text-sm font-semibold truncate">
                          {{ group.bestWorkout.title }}
                        </div>
                        <UTooltip class="shrink-0">
                          <template #text>
                            <div class="p-1">
                              <div class="font-semibold mb-1 text-xs">
                                {{ t('dedup_quality') }} {{ group.bestWorkout.completenessScore }}
                              </div>
                              <div class="grid grid-cols-2 gap-x-3 gap-y-1">
                                <div
                                  v-for="badge in getDataBadges(group.bestWorkout)"
                                  :key="badge.label"
                                  class="flex items-center gap-1 text-2xs"
                                >
                                  <UIcon :name="badge.icon" class="w-3 h-3" :class="badge.color" />
                                  <span>{{ badge.label }}</span>
                                </div>
                              </div>
                            </div>
                          </template>
                          <div
                            class="flex text-warning"
                            tabindex="0"
                            role="img"
                            :aria-label="`${t('dedup_quality')} ${group.bestWorkout.completenessScore}`"
                          >
                            <UIcon
                              v-for="i in 5"
                              :key="i"
                              :name="
                                i <= getQualityStars(group.bestWorkout.completenessScore)
                                  ? 'i-ph-star-fill'
                                  : 'i-ph-star-bold'
                              "
                              class="w-3 h-3"
                            />
                          </div>
                        </UTooltip>
                      </div>
                      <div class="text-xs text-muted flex items-center justify-between w-full">
                        <div class="flex items-center gap-2 overflow-hidden">
                          <span class="truncate"
                            >{{ formatSource(group.bestWorkout) }} •
                            {{ formatDurationCompact(group.bestWorkout.durationSec) }}</span
                          >
                          <span
                            v-if="group.originalGroup.proposedLink"
                            class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-elevated text-2xs text-info border border-default truncate max-w-[150px]"
                          >
                            <UIcon name="i-ph-link-bold" class="w-3 h-3 shrink-0" />
                            <span class="truncate">{{
                              group.originalGroup.proposedLink.title
                            }}</span>
                          </span>
                        </div>
                        <div class="flex items-center gap-1 shrink-0 ml-2">
                          <UTooltip
                            v-for="badge in getDataBadges(group.bestWorkout)"
                            :key="badge.label"
                            :text="badge.label"
                          >
                            <UIcon
                              role="img"
                              :aria-label="badge.label"
                              :name="badge.icon"
                              class="w-3.5 h-3.5 opacity-50 hover:opacity-100 transition-opacity"
                            />
                          </UTooltip>
                        </div>
                      </div>
                    </div>
                  </div>
                  <UBadge
                    color="success"
                    variant="subtle"
                    size="xs"
                    class="shrink-0 w-[75px] justify-center"
                    >{{ t('dedup_primary') }}</UBadge
                  >
                </div>
              </div>

              <!-- Duplicates to Merge -->
              <div :class="{ 'opacity-50 grayscale': !selectedGroups.has(group.bestWorkout.id) }">
                <div class="text-xs text-warning font-semibold mb-1 flex items-center gap-1">
                  <UIcon name="i-ph-link-bold" class="w-3 h-3" />
                  {{ t('dedup_merging_linking') }}
                </div>
                <div class="divide-y divide-default">
                  <div
                    v-for="dup in group.others"
                    :key="dup.id"
                    class="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0"
                  >
                    <div class="flex items-center gap-2 flex-1 min-w-0">
                      <UiSportIcon :type="dup.type" size="sm" />
                      <div class="flex-1 min-w-0">
                        <div class="flex items-center justify-between gap-2 mb-0.5">
                          <div class="text-sm text-default truncate">
                            {{ dup.title }}
                          </div>
                          <UTooltip class="shrink-0">
                            <template #text>
                              <div class="p-1">
                                <div class="font-semibold mb-1 text-xs">
                                  {{ t('dedup_quality') }} {{ dup.completenessScore }}
                                </div>
                                <div class="grid grid-cols-2 gap-x-3 gap-y-1">
                                  <div
                                    v-for="badge in getDataBadges(dup)"
                                    :key="badge.label"
                                    class="flex items-center gap-1 text-2xs"
                                  >
                                    <UIcon :name="badge.icon" class="w-3 h-3" />
                                    <span>{{ badge.label }}</span>
                                  </div>
                                </div>
                              </div>
                            </template>
                            <div
                              class="flex text-dimmed"
                              tabindex="0"
                              role="img"
                              :aria-label="`${t('dedup_quality')} ${dup.completenessScore}`"
                            >
                              <UIcon
                                v-for="i in 5"
                                :key="i"
                                :name="
                                  i <= getQualityStars(dup.completenessScore)
                                    ? 'i-ph-star-fill'
                                    : 'i-ph-star-bold'
                                "
                                class="w-3 h-3"
                              />
                            </div>
                          </UTooltip>
                        </div>
                        <div class="text-xs text-muted flex items-center justify-between w-full">
                          <span
                            >{{ formatSource(dup) }} •
                            {{ formatDurationCompact(dup.durationSec) }}</span
                          >
                          <div class="flex items-center gap-1">
                            <UTooltip
                              v-for="badge in getDataBadges(dup)"
                              :key="badge.label"
                              :text="badge.label"
                            >
                              <UIcon
                                role="img"
                                :aria-label="badge.label"
                                :name="badge.icon"
                                class="w-3.5 h-3.5 opacity-40 hover:opacity-100 transition-opacity"
                              />
                            </UTooltip>
                          </div>
                        </div>
                      </div>
                    </div>
                    <UBadge
                      color="warning"
                      variant="subtle"
                      size="xs"
                      class="shrink-0 w-[75px] justify-center"
                      >{{ t('dedup_duplicate') }}</UBadge
                    >
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Success State -->
        <div v-else-if="state === 'success'" class="text-center py-6">
          <UIcon
            :name="resultStats.skipped > 0 ? 'i-ph-warning-bold' : 'i-ph-check-circle-bold'"
            class="w-12 h-12 mx-auto mb-2"
            :class="resultStats.skipped > 0 ? 'text-warning' : 'text-success'"
          />
          <h3 class="text-base font-semibold text-highlighted">
            {{ resultStats.skipped > 0 ? t('dedup_done_skipped') : t('dedup_done') }}
          </h3>
          <p class="text-toned mt-2">
            <template
              v-for="(part, index) in markedParts(
                t('dedup_result', { kept: resultStats.kept, deleted: resultStats.deleted })
              )"
              :key="index"
            >
              <strong v-if="index % 2">{{ part }}</strong>
              <template v-else>{{ part }}</template>
            </template>
          </p>
          <p v-if="resultStats.skipped > 0" role="status" class="text-warning mt-2">
            {{ t('dedup_skipped', { count: resultStats.skipped }) }}
          </p>
          <ul v-if="skippedGroups.length" class="mt-2 text-sm text-default">
            <li v-for="group in skippedGroups" :key="group.number">
              {{ t('dedup_group') }} {{ group.number }} · {{ group.title }}
            </li>
          </ul>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex justify-end gap-3 w-full">
        <!-- Idle Footer -->
        <template v-if="state === 'idle'">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                isOpen = false
              }
            "
            >{{ t('dedup_cancel') }}</UButton
          >
          <UButton
            color="primary"
            @click="
              () => {
                void startScan()
              }
            "
            >{{ t('dedup_scan') }}</UButton
          >
        </template>

        <!-- Scanning/Processing Footer -->
        <template v-else-if="state === 'scanning' || state === 'processing'">
          <UButton color="neutral" variant="ghost" disabled>{{ t('dedup_processing') }}</UButton>
        </template>

        <!-- Review Footer -->
        <template v-else-if="state === 'review'">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                isOpen = false
              }
            "
            >{{ t('dedup_cancel') }}</UButton
          >
          <UButton
            v-if="duplicateGroups.length > 0"
            color="primary"
            :disabled="selectedGroups.size === 0"
            @click="
              () => {
                void confirmDeduplication()
              }
            "
          >
            {{ t('dedup_merge_groups', { count: selectedGroups.size }) }}
          </UButton>
          <UButton
            v-else
            color="primary"
            @click="
              () => {
                isOpen = false
              }
            "
            >{{ t('dedup_done_button') }}</UButton
          >
        </template>

        <!-- Success Footer -->
        <template v-else-if="state === 'success'">
          <UButton v-if="resultStats.skipped > 0" color="warning" @click="startScan">{{
            t('dedup_scan_again')
          }}</UButton>
          <UButton
            color="primary"
            @click="
              () => {
                void finish()
              }
            "
            >{{ t('dedup_close') }}</UButton
          >
        </template>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  import { getWorkoutSourceLabel } from '~/utils/workout-source'

  import { trackStartedRun, useUserRuns } from '~/composables/useUserRuns'

  const { t } = useTranslate('activities')
  const { t: tWorkout } = useTranslate('workout')
  const { formatLocalizedDate } = useLocalizedDate()
  const { timezone } = useFormat()

  const isOpen = defineModel<boolean>('open')
  const emit = defineEmits(['updated'])

  // Translated sentences mark the emphasised numbers with <b> tags.
  function markedParts(sentence: string) {
    return sentence.split(/<\/?b>/)
  }
  const { runs } = useUserRuns()

  type DedupeState = 'idle' | 'scanning' | 'review' | 'processing' | 'success'
  const state = ref<DedupeState>('idle')
  const duplicateGroups = ref<any[]>([])
  const resultStats = ref({ kept: 0, deleted: 0, skipped: 0 })
  const skippedGroups = ref<{ number: number; title: string }[]>([])
  const currentTaskId = ref<string | null>(null)
  const selectedGroups = ref<Set<string>>(new Set())

  // Once queued, a long-running scan or merge can continue in the background.
  const submitting = computed(
    () => !currentTaskId.value && (state.value === 'scanning' || state.value === 'processing')
  )

  const allSelected = computed({
    get: () =>
      duplicateGroups.value.length > 0 &&
      selectedGroups.value.size === duplicateGroups.value.length,
    set: (val) => {
      if (val) {
        selectedGroups.value = new Set(duplicateGroups.value.map((g) => g.bestWorkout.id))
      } else {
        selectedGroups.value = new Set()
      }
    }
  })

  function toggleSelection(id: string) {
    if (selectedGroups.value.has(id)) {
      selectedGroups.value.delete(id)
    } else {
      selectedGroups.value.add(id)
    }
    // Trigger reactivity for Set
    selectedGroups.value = new Set(selectedGroups.value)
  }

  // Watch for run completion. The run can end before the request that started it has answered.
  watch(
    [runs, currentTaskId],
    ([newRuns]) => {
      if (!currentTaskId.value) return

      // Only monitor if we are in a waiting state
      if (state.value !== 'scanning' && state.value !== 'processing') return

      const run = newRuns.find((r) => r.id === currentTaskId.value)
      if (!run) return

      if (run.status === 'COMPLETED' && run.output) {
        if (state.value === 'scanning') {
          processScanResults(run.output)
        } else if (state.value === 'processing') {
          resultStats.value = {
            kept: run.output.workoutsKept || 0,
            deleted: run.output.workoutsDeleted || 0,
            skipped: run.output.groupsSkipped || 0
          }
          const skipped = new Set(run.output.skippedBestWorkoutIds ?? [])
          skippedGroups.value = duplicateGroups.value.flatMap(({ bestWorkout }, index) =>
            skipped.has(bestWorkout.id) ? [{ number: index + 1, title: bestWorkout.title }] : []
          )
          state.value = 'success'
          emit('updated')
        }
        currentTaskId.value = null // Stop watching this ID
      } else if (
        ['FAILED', 'CRASHED', 'CANCELED', 'TIMED_OUT'].includes(run.status) ||
        // It ended, but its result is no longer stored.
        (run.status === 'COMPLETED' && run.output === null)
      ) {
        handleError(t.value('dedup_task_failed'))
        currentTaskId.value = null
      }
    },
    { deep: true }
  )

  function formatSource(workout: any) {
    return getWorkoutSourceLabel(workout, tWorkout.value) || t.value('dedup_unknown')
  }

  function formatDurationCompact(seconds: number): string {
    const h = Math.floor(seconds / 3600)
    const m = Math.floor((seconds % 3600) / 60)
    if (h > 0) return `${h}h ${m}m`
    return `${m}m`
  }

  async function startScan() {
    currentTaskId.value = null
    duplicateGroups.value = []
    selectedGroups.value = new Set()
    resultStats.value = { kept: 0, deleted: 0, skipped: 0 }
    state.value = 'scanning'
    try {
      const res = await ($fetch as any)('/api/workouts/deduplicate', {
        method: 'POST',
        timeout: 60_000,
        body: { dryRun: true }
      })

      if (res.success && res.taskId) {
        trackStartedRun(res.taskId, 'deduplicate-workouts')
        currentTaskId.value = res.taskId
        // Watcher will handle the rest
      }
    } catch (err) {
      handleError(t.value('dedup_scan_failed'))
    }
  }

  function processScanResults(output: any) {
    // Output format from trigger: { success: true, dryRun: true, duplicateGroups: [...] }
    // Each group: { workouts: [], bestWorkoutId: string, toDelete: string[] }

    const groups = output.duplicateGroups || []

    // Transform for UI
    duplicateGroups.value = groups.map((g: any) => {
      const bestWorkout = g.workouts.find((w: any) => w.id === g.bestWorkoutId)
      const others = g.workouts.filter((w: any) => w.id !== g.bestWorkoutId)
      return {
        bestWorkout,
        others,
        originalGroup: g
      }
    })

    selectedGroups.value = new Set(
      duplicateGroups.value.filter((g) => !g.originalGroup.uncertain).map((g) => g.bestWorkout.id)
    )

    state.value = 'review'
  }

  async function confirmDeduplication() {
    if (selectedGroups.value.size === 0) return

    state.value = 'processing'
    try {
      const res = await ($fetch as any)('/api/workouts/deduplicate', {
        method: 'POST',
        timeout: 60_000,
        body: {
          dryRun: false,
          // During a release an older server or worker can get this. Without the ids it merges all.
          targetBestWorkoutIds: Array.from(selectedGroups.value),
          // The worker compares again: it may only merge what is on the screen.
          reviewedGroups: duplicateGroups.value
            .filter((g) => selectedGroups.value.has(g.bestWorkout.id))
            .map((g) => ({
              bestWorkoutId: g.bestWorkout.id,
              workoutIds: [g.bestWorkout, ...g.others].map((w: any) => w.id)
            }))
        }
      })

      if (res.success && res.taskId) {
        trackStartedRun(res.taskId, 'deduplicate-workouts')
        currentTaskId.value = res.taskId
        // Watcher will handle the rest
      }
    } catch (err) {
      handleError(t.value('dedup_start_failed'), 'review')
    }
  }

  function handleError(msg: string, nextState: DedupeState = 'idle') {
    state.value = nextState
    const toast = useToast()
    toast.add({
      title: t.value('dedup_error'),
      description: msg,
      color: 'error'
    })
  }

  function finish() {
    isOpen.value = false
    // Reset state after a delay so transition looks nice
    setTimeout(() => {
      state.value = 'idle'
      duplicateGroups.value = []
    }, 300)
  }

  function getDataBadges(workout: any) {
    const badges = []
    if (workout.averageHr > 0)
      badges.push({ icon: 'i-ph-heart-bold', label: t.value('dedup_badge_hr') })
    if (workout.averageWatts > 0)
      badges.push({ icon: 'i-ph-lightning-bold', label: t.value('dedup_badge_power') })
    if (workout.distanceMeters > 0) badges.push({ icon: 'i-ph-map-pin-bold', label: 'GPS' })
    if (workout.averageCadence > 0)
      badges.push({ icon: 'i-ph-sneaker-move-bold', label: t.value('dedup_badge_cadence') })
    if (workout.streams)
      badges.push({
        icon: 'i-ph-chart-bar-bold',
        label: t.value('dedup_badge_streams'),
        color: 'text-success'
      })
    if (workout.exercises && workout.exercises.length > 0)
      badges.push({
        icon: 'i-ph-clipboard-text-bold',
        label: t.value('dedup_badge_exercises'),
        color: 'text-info'
      })
    if (workout.elevationGain > 0)
      badges.push({
        icon: 'i-ph-trend-up-bold',
        label: t.value('dedup_badge_elevation'),
        color: 'text-muted'
      })
    return badges
  }

  function getQualityStars(score: number) {
    // Normalize score (0-150+) to 1-5 stars
    // < 30: 1 star
    // 30-60: 2 stars
    // 60-90: 3 stars
    // 90-120: 4 stars
    // > 120: 5 stars
    if (!score) return 1
    if (score > 120) return 5
    if (score > 90) return 4
    if (score > 60) return 3
    if (score > 30) return 2
    return 1
  }
</script>
