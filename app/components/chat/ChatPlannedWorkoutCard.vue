<script setup lang="ts">
  import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
  import { useTranslate } from '@tolgee/vue'
  import MiniWorkoutChart from '~/components/workouts/MiniWorkoutChart.vue'
  import WorkoutMessagesTimeline from '~/components/workouts/WorkoutMessagesTimeline.vue'
  import { hasRenderableStructure } from '~/utils/workout-structure'

  const props = defineProps<{
    toolName: string
    response: any
    args?: Record<string, any>
  }>()
  const { formatLocalizedDate } = useLocalizedDate()
  const { t } = useTranslate('chat')

  const ACTIVE_RUN_STATUSES = new Set([
    'EXECUTING',
    'QUEUED',
    'WAITING_FOR_DEPLOY',
    'REATTEMPTING',
    'FROZEN',
    'PENDING_VERSION',
    'DELAYED',
    'WAITING'
  ])
  const FINAL_RUN_STATUSES = new Set([
    'COMPLETED',
    'FAILED',
    'CANCELED',
    'TIMED_OUT',
    'CRASHED',
    'SYSTEM_FAILURE'
  ])
  const SYNC_PENDING_STATUSES = new Set(['PENDING', 'QUEUED_FOR_SYNC'])
  const STRUCTURE_WAIT_TIMEOUT_MS = 120_000
  const EXPECTS_STRUCTURE_TOOL_NAMES = new Set([
    'create_planned_workout',
    'update_planned_workout',
    'adjust_planned_workout',
    'generate_planned_workout_structure',
    'set_planned_workout_structure',
    'patch_planned_workout_structure'
  ])

  const isExpanded = ref(false)
  const showSteps = ref(false)
  const showMessages = ref(false)
  const showRaw = ref(false)

  const liveWorkout = ref<any | null>(null)
  const liveSportSettings = ref<any | null>(null)
  const runStatus = ref<string | null>(null)
  const runError = ref<string | null>(null)
  const pollError = ref<string | null>(null)
  const isPolling = ref(false)
  const pollStartedAt = ref<number | null>(null)

  const directWorkoutId = computed(() => {
    const response = props.response || {}
    return response.workout_id || props.args?.workout_id
  })

  const workoutId = computed(() => directWorkoutId.value)

  const runId = computed(() => {
    const response = props.response || {}
    return response.run_id || response.taskId || null
  })

  const structureEnqueueFailed = computed(() => {
    return (
      props.response?.structure_generation === 'failed' || Boolean(props.response?.structure_error)
    )
  })

  const expectsStructure = computed(() => {
    if (structureEnqueueFailed.value) return false
    if (!EXPECTS_STRUCTURE_TOOL_NAMES.has(props.toolName)) return false

    if (props.toolName === 'create_planned_workout') {
      return (
        props.args?.generate_structure !== false &&
        props.response?.structure_generation !== 'exists' &&
        props.response?.structure_generation !== 'skipped'
      )
    }

    if (props.toolName === 'update_planned_workout') {
      return (
        props.args?.generate_structure !== false &&
        props.response?.structure_generation !== 'skipped'
      )
    }

    return true
  })

  const runStatusLabel = computed(() => {
    if (!runStatus.value) return null
    if (ACTIVE_RUN_STATUSES.has(runStatus.value)) return t.value('planned_job_running')
    if (runStatus.value === 'COMPLETED') return t.value('planned_job_completed')
    return t.value('planned_job_status', { status: runStatus.value.toLowerCase() })
  })

  const plannedWorkout = computed(() => {
    if (liveWorkout.value && typeof liveWorkout.value === 'object') {
      return {
        id: liveWorkout.value.id,
        title: liveWorkout.value.title || t.value('planned_workout'),
        date: liveWorkout.value.date,
        startTime: liveWorkout.value.startTime,
        type: liveWorkout.value.type || 'Ride',
        durationSec: liveWorkout.value.durationSec,
        tss: liveWorkout.value.tss,
        syncStatus: liveWorkout.value.syncStatus,
        syncError: liveWorkout.value.syncError,
        structuredWorkout: liveWorkout.value.structuredWorkout
      }
    }

    const response = props.response || {}

    if (response?.structuredWorkout && typeof response.structuredWorkout === 'object') {
      return {
        ...response,
        id: response.workout_id || props.args?.workout_id,
        startTime: response.start_time || response.startTime,
        syncStatus: response.status
      }
    }

    const structure = response?.structured_workout || response?.structuredWorkout
    if (structure && typeof structure === 'object') {
      const durationMinutes =
        typeof response.duration_minutes === 'number' ? response.duration_minutes : undefined

      return {
        id: response.workout_id || props.args?.workout_id,
        title: response.title || t.value('planned_workout'),
        date: response.date,
        startTime: response.start_time || response.startTime,
        type: response.type || 'Ride',
        durationSec:
          typeof response.durationSec === 'number'
            ? response.durationSec
            : durationMinutes
              ? durationMinutes * 60
              : undefined,
        tss: response.tss,
        syncStatus: response.status,
        structuredWorkout: structure
      }
    }

    if (workoutId.value) {
      return {
        id: workoutId.value,
        title: response.title || t.value('planned_workout'),
        date: response.date,
        startTime: response.start_time || response.startTime,
        type: response.type || 'Ride',
        durationSec:
          typeof response.duration_minutes === 'number'
            ? response.duration_minutes * 60
            : undefined,
        syncStatus: response.status,
        structuredWorkout: null
      }
    }

    return null
  })

  const hasVisualization = computed(() => {
    return hasRenderableStructure(plannedWorkout.value)
  })

  const chartPreference = computed<'power' | 'hr' | 'pace'>(() => {
    const steps = plannedWorkout.value?.structuredWorkout?.steps
    if (!Array.isArray(steps)) return 'power'

    const hasPace = steps.some((s: any) => s?.pace)
    const hasHr = steps.some((s: any) => s?.heartRate)
    const hasPower = steps.some((s: any) => s?.power)

    if (hasPower) return 'power'
    if (hasHr) return 'hr'
    if (hasPace) return 'pace'
    return 'power'
  })

  const flattenedSteps = computed(() => {
    const steps = plannedWorkout.value?.structuredWorkout?.steps
    if (!Array.isArray(steps)) return []

    const flatten = (items: any[], depth = 0): any[] => {
      const out: any[] = []

      for (const item of items) {
        const children = Array.isArray(item?.steps) ? item.steps : []
        if (children.length > 0) {
          const repsRaw = Number(item?.reps ?? item?.repeat ?? item?.intervals)
          const reps = repsRaw > 1 ? repsRaw : 1
          for (let i = 0; i < reps; i++) {
            out.push(...flatten(children, depth + 1))
          }
          continue
        }

        out.push({
          ...item,
          _depth: depth
        })
      }

      return out
    }

    return flatten(steps)
  })

  const plannedWorkoutLink = computed(() => {
    const id = plannedWorkout.value?.id
    return id ? `/workouts/planned/${id}` : undefined
  })

  const isStructureRunning = computed(
    () =>
      !props.response?.structure_job_in_flight &&
      Boolean(runStatus.value && ACTIVE_RUN_STATUSES.has(runStatus.value)) &&
      expectsStructure.value &&
      !hasVisualization.value
  )

  const syncStatusLabel = computed(() => {
    if (props.response?.structure_job_in_flight) {
      return t.value('planned_blocked')
    }

    const status = (plannedWorkout.value?.syncStatus || props.response?.status || '').toUpperCase()
    const waitingForStructure = expectsStructure.value && !hasVisualization.value
    const structureJobActive = Boolean(runStatus.value && ACTIVE_RUN_STATUSES.has(runStatus.value))

    if (structureJobActive && waitingForStructure) return t.value('planned_generating')
    if (waitingForStructure) return t.value('planned_waiting_structure')
    if (!status) return null
    if (props.response?.intervals_synced && status === 'SYNCED') return t.value('planned_pushed')
    if (expectsStructure.value && status === 'SYNCED' && !isOperationComplete.value) {
      return t.value('planned_waiting_structure_sync')
    }
    if (status === 'SYNCED') return t.value('planned_synced')
    if (status === 'LOCAL_ONLY') return t.value('planned_local_only')
    if (SYNC_PENDING_STATUSES.has(status)) return t.value('planned_waiting_sync')
    if (status === 'FAILED') return t.value('planned_sync_failed')
    return t.value('planned_sync_status', { status })
  })

  const operationStatusText = computed(() => {
    if (props.response?.success === false) {
      return props.response?.error || t.value('planned_op_failed')
    }

    if (props.response?.structure_error) return props.response.structure_error
    if (props.response?.structure_generation === 'failed') {
      return t.value('planned_generation_start_failed')
    }

    if (runError.value) return runError.value
    if (pollError.value) return pollError.value
    if (isStructureRunning.value) return syncStatusLabel.value
    if (isJobRunning.value) return runStatusLabel.value
    if (syncStatusLabel.value) return syncStatusLabel.value
    if (runStatusLabel.value && runStatus.value !== 'COMPLETED') return runStatusLabel.value
    if (props.response?.success) return t.value('planned_op_success')
    return null
  })

  const currentSyncStatus = computed(() =>
    String(plannedWorkout.value?.syncStatus || props.response?.status || '').toUpperCase()
  )

  const isOperationComplete = computed(() => {
    if (props.response?.success === false) return false
    if (structureEnqueueFailed.value) return true
    if (runError.value || pollError.value) return false
    if (runStatus.value && ACTIVE_RUN_STATUSES.has(runStatus.value)) return false
    if (SYNC_PENDING_STATUSES.has(currentSyncStatus.value)) return false
    if (expectsStructure.value && !hasVisualization.value) return false
    if (runId.value && runStatus.value && !FINAL_RUN_STATUSES.has(runStatus.value)) return false
    return true
  })

  const showStatusLine = computed(() => {
    if (props.response?.success === false) return true
    if (structureEnqueueFailed.value) return true
    if (runError.value || pollError.value) return true
    if (runStatus.value && ACTIVE_RUN_STATUSES.has(runStatus.value)) return true
    if (SYNC_PENDING_STATUSES.has(currentSyncStatus.value)) return true
    return !isOperationComplete.value
  })

  const isJobRunning = computed(() => {
    return Boolean(runStatus.value && ACTIVE_RUN_STATUSES.has(runStatus.value))
  })

  const displayDate = computed(() => {
    const date = plannedWorkout.value?.date
    if (!date) return null
    return formatLocalizedDate(date, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC'
    })
  })

  const displayStartTime = computed(() => {
    if (!isOperationComplete.value) return null
    const time = plannedWorkout.value?.startTime
    return time || null
  })

  const shouldRenderCard = computed(() => {
    return Boolean(plannedWorkout.value || operationStatusText.value || workoutId.value)
  })

  const rawPayload = computed(() => {
    if (liveWorkout.value && typeof liveWorkout.value === 'object') {
      return liveWorkout.value
    }
    return props.response
  })

  const generationWarningIssues = computed(() => {
    const settings = liveSportSettings.value
    if (!settings) return []

    const issues: string[] = []
    const primaryMetric = settings?.targetPolicy?.primaryMetric || null
    const paceMode = settings?.targetFormatPolicy?.pace?.mode || null
    const hrMode = settings?.targetFormatPolicy?.heartRate?.mode || null
    const powerMode = settings?.targetFormatPolicy?.power?.mode || null
    const hasThresholdPace = Number(settings?.thresholdPace || 0) > 0
    const hasPaceZones = Array.isArray(settings?.paceZones) && settings.paceZones.length > 0
    const hasFtp = Number(settings?.ftp || 0) > 0
    const hasPowerZones = Array.isArray(settings?.powerZones) && settings.powerZones.length > 0
    const hasLthr = Number(settings?.lthr || 0) > 0
    const hasMaxHr = Number(settings?.maxHr || 0) > 0
    const hasHrZones = Array.isArray(settings?.hrZones) && settings.hrZones.length > 0

    if (primaryMetric === 'pace' && !hasThresholdPace) {
      issues.push(t.value('planned_warn_primary_pace'))
    }

    if (
      (primaryMetric === 'pace' || paceMode === 'zone' || paceMode === 'absolutePace') &&
      !hasThresholdPace
    ) {
      issues.push(t.value('planned_warn_pace_targets'))
    }

    if ((primaryMetric === 'pace' || paceMode === 'zone') && !hasPaceZones) {
      issues.push(t.value('planned_warn_pace_zones'))
    }

    if (primaryMetric === 'power' && !hasFtp) {
      issues.push(t.value('planned_warn_primary_power'))
    }

    if ((primaryMetric === 'power' || powerMode === 'zone') && !hasPowerZones) {
      issues.push(t.value('planned_warn_power_zones'))
    }

    if (primaryMetric === 'heartRate' && !hasLthr && !hasMaxHr) {
      issues.push(t.value('planned_warn_primary_hr'))
    }

    if (
      (primaryMetric === 'heartRate' || hrMode === 'zone') &&
      !hasHrZones &&
      !hasLthr &&
      !hasMaxHr
    ) {
      issues.push(t.value('planned_warn_hr_zones'))
    }

    return issues
  })

  let runPollTimer: ReturnType<typeof setInterval> | null = null
  let workoutPollTimer: ReturnType<typeof setInterval> | null = null
  let cardActive = true
  // Only the newest startPolling() call may create timers after its requests resolve
  let latestPollingStart = 0

  const clearRunPolling = () => {
    if (runPollTimer) {
      clearInterval(runPollTimer)
      runPollTimer = null
    }
  }

  const clearWorkoutPolling = () => {
    if (workoutPollTimer) {
      clearInterval(workoutPollTimer)
      workoutPollTimer = null
    }
  }

  const clearPolling = () => {
    clearRunPolling()
    clearWorkoutPolling()
    isPolling.value = false
    pollStartedAt.value = null
  }

  const fetchWorkout = async () => {
    if (!cardActive || !workoutId.value) return

    try {
      const data = (await ($fetch as any)(`/api/workouts/planned/${workoutId.value}`)) as {
        workout?: any
        sportSettings?: any
      }
      if (!cardActive) return
      const workout = data?.workout || data
      if (workout && typeof workout === 'object') {
        liveWorkout.value = workout
      }
      if (data?.sportSettings && typeof data.sportSettings === 'object') {
        liveSportSettings.value = data.sportSettings
      }
      pollError.value = null
    } catch (error: any) {
      pollError.value = error?.data?.message || error?.message || t.value('planned_refresh_failed')
    }
  }

  const fetchRunStatus = async () => {
    if (!cardActive || !runId.value) return

    try {
      const run = (await ($fetch as any)(`/api/runs/${runId.value}`)) as {
        status?: string
        error?: any
      }
      runStatus.value = run?.status || null
      runError.value =
        typeof run?.error === 'string' ? run.error : run?.error?.message || run?.error?.name || null
    } catch (error: any) {
      runError.value = error?.data?.message || error?.message || t.value('planned_run_read_failed')
      clearRunPolling()
    }
  }

  const checkStructureWaitTimeout = () => {
    if (
      runId.value ||
      !expectsStructure.value ||
      hasVisualization.value ||
      structureEnqueueFailed.value ||
      !pollStartedAt.value
    ) {
      return false
    }

    return Date.now() - pollStartedAt.value > STRUCTURE_WAIT_TIMEOUT_MS
  }

  const startPolling = async () => {
    if (!cardActive) return
    const pollingStart = ++latestPollingStart
    const isSuperseded = () => !cardActive || pollingStart !== latestPollingStart
    clearPolling()
    pollStartedAt.value = Date.now()

    if (props.toolName === 'create_planned_workout' && !workoutId.value) {
      pollError.value = t.value('planned_no_id')
      return
    }

    const hasRun = Boolean(runId.value)
    const hasWorkout = Boolean(workoutId.value)
    if (!hasRun && !hasWorkout) return

    isPolling.value = true

    if (hasWorkout) {
      await fetchWorkout()
      if (isSuperseded()) return
      workoutPollTimer = setInterval(async () => {
        if (!cardActive) {
          clearPolling()
          return
        }
        if (checkStructureWaitTimeout()) {
          pollError.value = t.value('planned_no_generation')
          clearPolling()
          return
        }

        await fetchWorkout()

        const syncStatus = String(liveWorkout.value?.syncStatus || '').toUpperCase()
        const hasStructure = hasVisualization.value
        const shouldContinueForSync = SYNC_PENDING_STATUSES.has(syncStatus)
        const shouldContinueForStructure = expectsStructure.value && !hasStructure

        if (!shouldContinueForSync && !shouldContinueForStructure && !hasRun) {
          clearPolling()
        }
      }, 4000)
    }

    if (hasRun) {
      await fetchRunStatus()
      if (isSuperseded()) return
      runPollTimer = setInterval(async () => {
        if (!cardActive) {
          clearRunPolling()
          return
        }
        await fetchRunStatus()

        if (runStatus.value && FINAL_RUN_STATUSES.has(runStatus.value)) {
          clearRunPolling()

          if (hasWorkout) {
            await fetchWorkout()
          }

          const syncStatus = String(liveWorkout.value?.syncStatus || '').toUpperCase()
          const waitingSync = SYNC_PENDING_STATUSES.has(syncStatus)
          const waitingStructure = expectsStructure.value && !hasVisualization.value
          if (!waitingSync && !waitingStructure) {
            clearWorkoutPolling()
            isPolling.value = false
          }
        }
      }, 3000)
    }
  }

  const toggleExpanded = () => {
    isExpanded.value = !isExpanded.value
    if (!isExpanded.value) {
      showSteps.value = false
      showMessages.value = false
      showRaw.value = false
    }
  }

  const formatDuration = (durationSec?: number) => {
    if (!durationSec) return '-'
    const totalMinutes = Math.round(durationSec / 60)
    const hours = Math.floor(totalMinutes / 60)
    const minutes = totalMinutes % 60
    if (hours === 0) return `${minutes}m`
    if (minutes === 0) return `${hours}h`
    return `${hours}h ${minutes}m`
  }

  const formatStepTarget = (step: any) => {
    if (step?.power?.range) {
      return `${Math.round(step.power.range.start * 100)}-${Math.round(step.power.range.end * 100)}% FTP`
    }
    if (step?.power?.value) return `${Math.round(step.power.value * 100)}% FTP`
    if (step?.heartRate?.range) {
      return `${Math.round(step.heartRate.range.start * 100)}-${Math.round(step.heartRate.range.end * 100)}% LTHR`
    }
    if (step?.heartRate?.value) return `${Math.round(step.heartRate.value * 100)}% LTHR`
    if (step?.pace?.range) {
      return `${Math.round(step.pace.range.start * 100)}-${Math.round(step.pace.range.end * 100)}% pace`
    }
    if (step?.pace?.value) return `${Math.round(step.pace.value * 100)}% pace`
    return '-'
  }

  const formatStepDuration = (step: any) => {
    const sec = Number(step?.durationSeconds || step?.duration || 0)
    if (!sec) return '-'
    const min = Math.floor(sec / 60)
    const rem = sec % 60
    if (min === 0) return `${rem}s`
    if (rem === 0) return `${min}m`
    return `${min}:${String(rem).padStart(2, '0')}`
  }

  const formatJson = (obj: any) => {
    try {
      return JSON.stringify(obj, null, 2)
    } catch {
      return String(obj)
    }
  }

  // Watched from onMounted: a server render (shared chats) never unmounts, so its
  // polling timers would run forever
  onMounted(() => {
    watch(
      [
        workoutId,
        runId,
        () => props.response?.status,
        () => props.response?.success,
        () => props.toolName,
        () => props.args?.date,
        () => props.args?.title
      ],
      () => {
        startPolling()
      },
      { immediate: true }
    )
  })

  onUnmounted(() => {
    cardActive = false
    clearPolling()
  })
</script>

<template>
  <div
    v-if="shouldRenderCard"
    class="my-3 rounded-lg border border-default bg-muted/50 overflow-hidden"
  >
    <button
      class="w-full px-4 py-3 flex items-start gap-3 hover:bg-elevated transition-colors"
      :class="{ 'border-b border-default': isExpanded }"
      @click="
        () => {
          void toggleExpanded()
        }
      "
    >
      <UIcon
        :name="hasVisualization ? 'i-heroicons-calendar-days' : 'i-heroicons-wrench-screwdriver'"
        class="w-5 h-5 flex-shrink-0 mt-0.5 text-blue-500"
      />

      <div class="flex-1 min-w-0 text-left">
        <div class="font-medium text-sm text-highlighted truncate">
          {{ plannedWorkout?.title || t('planned_operation') }}
        </div>
        <div class="text-xs text-muted mt-0.5 flex flex-wrap gap-2">
          <span v-if="displayDate">{{ displayDate }}</span>
          <span v-if="displayStartTime">{{ displayStartTime }}</span>
          <span v-if="plannedWorkout?.type">{{ plannedWorkout.type }}</span>
          <span v-if="plannedWorkout?.durationSec">{{
            formatDuration(plannedWorkout?.durationSec)
          }}</span>
          <span v-if="plannedWorkout?.tss">TSS {{ Math.round(plannedWorkout.tss) }}</span>
        </div>
        <div
          v-if="showStatusLine && (operationStatusText || isPolling)"
          class="text-xs mt-1"
          :class="
            props.response?.success === false || structureEnqueueFailed
              ? 'text-red-500'
              : 'text-emerald-600 dark:text-emerald-400'
          "
        >
          <span v-if="isJobRunning" class="inline-flex items-center gap-1.5">
            <UIcon name="i-heroicons-arrow-path" class="w-3 h-3 animate-spin" />
            {{ operationStatusText || t('planned_job_running') }}
          </span>
          <span v-else>
            {{ operationStatusText || t('planned_checking') }}
          </span>
        </div>
      </div>

      <MiniWorkoutChart
        v-if="hasVisualization"
        :workout="plannedWorkout?.structuredWorkout"
        :preference="chartPreference"
        :show-cadence="true"
        class="h-7 w-24 flex-shrink-0 mt-0.5"
      />

      <UIcon
        :name="isExpanded ? 'i-heroicons-chevron-up' : 'i-heroicons-chevron-down'"
        class="w-4 h-4 text-dimmed flex-shrink-0 mt-1"
      />
    </button>

    <div v-if="isExpanded" class="p-4 space-y-3">
      <div class="flex flex-wrap gap-2">
        <UButton
          v-if="flattenedSteps.length"
          size="xs"
          color="neutral"
          variant="soft"
          icon="i-heroicons-list-bullet"
          @click="
            () => {
              showSteps = !showSteps
            }
          "
        >
          {{ showSteps ? t('planned_hide_steps') : t('planned_show_steps') }}
        </UButton>
        <UButton
          v-if="plannedWorkout?.structuredWorkout?.messages?.length"
          size="xs"
          color="neutral"
          variant="soft"
          icon="i-heroicons-chat-bubble-left-right"
          @click="
            () => {
              showMessages = !showMessages
            }
          "
        >
          {{ showMessages ? t('planned_hide_cues') : t('planned_show_cues') }}
        </UButton>
        <UButton
          size="xs"
          color="neutral"
          variant="soft"
          icon="i-heroicons-code-bracket-square"
          @click="
            () => {
              showRaw = !showRaw
            }
          "
        >
          {{ showRaw ? t('planned_hide_json') : t('planned_show_json') }}
        </UButton>
        <UButton
          v-if="plannedWorkoutLink"
          :to="plannedWorkoutLink"
          size="xs"
          color="neutral"
          variant="soft"
          icon="i-heroicons-arrow-top-right-on-square"
        >
          {{ t('planned_open') }}
        </UButton>
      </div>

      <div
        v-if="pollError"
        class="rounded border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/20 p-2 text-xs text-red-700 dark:text-red-300"
      >
        {{ pollError }}
      </div>

      <div
        v-if="generationWarningIssues.length"
        class="rounded border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/20 p-3 text-xs text-amber-800 dark:text-amber-200 space-y-2"
      >
        <div class="font-semibold">{{ t('planned_target_warning') }}</div>
        <p>
          {{ t('planned_warning_intro') }}
          {{ generationWarningIssues.join(' ') }}
        </p>
      </div>

      <div v-if="showSteps && flattenedSteps.length" class="space-y-2">
        <div
          v-for="(step, index) in flattenedSteps"
          :key="`step-${index}`"
          class="rounded border border-default p-2 bg-default"
        >
          <div class="text-sm font-medium" :style="{ paddingLeft: `${(step._depth || 0) * 10}px` }">
            {{ step.name || step.type || t('planned_step_number', { number: index + 1 }) }}
          </div>
          <div class="text-xs text-muted mt-1 flex flex-wrap gap-2">
            <span>{{ formatStepDuration(step) }}</span>
            <span>{{ formatStepTarget(step) }}</span>
          </div>
        </div>
      </div>

      <WorkoutMessagesTimeline
        v-if="showMessages && plannedWorkout?.structuredWorkout?.messages?.length"
        :workout="plannedWorkout.structuredWorkout"
      />

      <div
        v-if="showRaw"
        class="rounded border border-default bg-default p-3 max-h-80 overflow-y-auto"
      >
        <pre
          class="text-xs text-toned overflow-x-auto whitespace-pre-wrap break-words"
        ><code>{{ formatJson(rawPayload) }}</code></pre>
      </div>
    </div>
  </div>
</template>
