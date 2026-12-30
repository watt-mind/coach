<script setup lang="ts">
  import { SERVER_MESSAGES } from '../../../shared/server-messages'
  import { useVisiblePolling } from '~/composables/useVisiblePolling'
  import { useEnumLabel } from '~/composables/useEnumLabel'

  import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
  import { useTranslate } from '@tolgee/vue'
  import { isFailedToolResult } from '~/utils/chat-message-state'
  import MiniWorkoutChart from '~/components/workouts/MiniWorkoutChart.vue'
  import WorkoutMessagesTimeline from '~/components/workouts/WorkoutMessagesTimeline.vue'
  import { formatStepTarget } from '~/utils/step-target-text'
  import { getStepRepeats } from '~/utils/workout-analytics'
  import { hasRenderableStructure } from '~/utils/workout-structure'

  const { activityTypeLabel } = useEnumLabel()
  const { errorText, serverText } = useServerMessage()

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
  const POLL_TIMEOUT_MS = 15_000
  // About two minutes of failed checks in a visible tab
  const MAX_WORKOUT_FAILURES = 30
  const MAX_RUN_FAILURES = 40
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

  const isFailed = computed(() => isFailedToolResult(props.response))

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

    // Rebuilds the steps only on request, and says so only then.
    if (props.toolName === 'update_planned_workout') {
      return (
        Boolean(props.response?.structure_generation || runId.value) &&
        props.response?.structure_generation !== 'skipped'
      )
    }

    return true
  })

  const runFailed = computed(
    () =>
      Boolean(runStatus.value && FINAL_RUN_STATUSES.has(runStatus.value)) &&
      runStatus.value !== 'COMPLETED'
  )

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
        const reps = getStepRepeats(item)
        if (children.length > 0) {
          for (let i = 0; i < reps; i++) {
            out.push(...flatten(children, depth + 1))
          }
          continue
        }

        for (let i = 0; i < reps; i++) out.push({ ...item, _depth: depth })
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
    const waitingForStructure =
      expectsStructure.value && !hasVisualization.value && !runFailed.value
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
    if (isFailed.value) {
      return props.response?.error || t.value('planned_op_failed')
    }

    if (structureEnqueueFailed.value) return serverText(SERVER_MESSAGES.chat_intervals_failed)

    if (runError.value) return runError.value
    if (pollError.value) return pollError.value
    if (runFailed.value) return runStatusLabel.value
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
    if (isFailed.value) return false
    if (structureEnqueueFailed.value) return true
    if (runError.value || pollError.value) return false
    if (runStatus.value && ACTIVE_RUN_STATUSES.has(runStatus.value)) return false
    if (SYNC_PENDING_STATUSES.has(currentSyncStatus.value)) return false
    if (expectsStructure.value && !hasVisualization.value) return false
    if (runId.value && runStatus.value && !FINAL_RUN_STATUSES.has(runStatus.value)) return false
    return true
  })

  const showStatusLine = computed(() => {
    if (isFailed.value) return true
    if (structureEnqueueFailed.value) return true
    if (runError.value || pollError.value || runFailed.value) return true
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

  const runPoll = useVisiblePolling()
  const workoutPoll = useVisiblePolling()
  let cardActive = true
  // Only the newest startPolling() call may create timers after its requests resolve
  let latestPollingStart = 0

  const clearPolling = () => {
    runPoll.stop()
    workoutPoll.stop()
    isPolling.value = false
    pollStartedAt.value = null
  }

  const fetchWorkout = async () => {
    if (!cardActive || !workoutId.value) return

    try {
      const data = (await ($fetch as any)(`/api/workouts/planned/${workoutId.value}`, {
        timeout: POLL_TIMEOUT_MS
      })) as {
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
      return 'loaded'
    } catch (error: any) {
      pollError.value = errorText(error) || t.value('planned_refresh_failed')
      return (error?.statusCode ?? error?.status) === 404 ? 'missing' : 'failed'
    }
  }

  const isWorkoutPending = () => {
    const syncStatus = String(liveWorkout.value?.syncStatus || '').toUpperCase()
    const shouldContinueForSync = SYNC_PENDING_STATUSES.has(syncStatus)
    const shouldContinueForStructure =
      expectsStructure.value && !hasVisualization.value && !runFailed.value
    return shouldContinueForSync || shouldContinueForStructure
  }

  let runOverAt: number | null = null
  let runFailures = 0

  const fetchRunStatus = async () => {
    if (!cardActive || !runId.value) return

    try {
      const run = (await ($fetch as any)(`/api/runs/${runId.value}`, {
        timeout: POLL_TIMEOUT_MS
      })) as {
        status?: string
        error?: any
      }
      runFailures = 0
      runStatus.value = run?.status || null
      if (runStatus.value && FINAL_RUN_STATUSES.has(runStatus.value)) runOverAt ??= Date.now()
      runError.value =
        typeof run?.error === 'string' ? run.error : run?.error?.message || run?.error?.name || null
    } catch (error: any) {
      const isFinal = [401, 403, 404].includes(error?.statusCode ?? error?.status)
      if (!isFinal && ++runFailures < MAX_RUN_FAILURES) return
      runStatus.value = null
      runError.value = errorText(error) || t.value('planned_run_read_failed')
      runOverAt ??= Date.now()
    }
  }

  const checkStructureWaitTimeout = () => {
    const waitingSince = runId.value ? runOverAt : pollStartedAt.value
    if (
      !expectsStructure.value ||
      hasVisualization.value ||
      structureEnqueueFailed.value ||
      !waitingSince
    ) {
      return false
    }

    return Date.now() - waitingSince > STRUCTURE_WAIT_TIMEOUT_MS
  }

  const startPolling = async () => {
    if (!cardActive) return
    const pollingStart = ++latestPollingStart
    const isSuperseded = () => !cardActive || pollingStart !== latestPollingStart
    clearPolling()
    runStatus.value = null
    runError.value = null
    runOverAt = null
    runFailures = 0
    pollStartedAt.value = Date.now()

    if (props.toolName === 'create_planned_workout' && !workoutId.value) {
      pollError.value = t.value('planned_no_id')
      return
    }

    const hasRun = Boolean(runId.value)
    const hasWorkout = Boolean(workoutId.value)
    if (!hasRun && !hasWorkout) return

    isPolling.value = true

    if (hasRun) {
      await fetchRunStatus()
      if (isSuperseded()) return
    }

    let needsFreshWorkout = false
    let failures = 0

    const readWorkout = async () => {
      // Completion during this read requires another one, even if this one succeeds.
      needsFreshWorkout = false
      const result = await fetchWorkout()
      if (isSuperseded()) return
      if (result === 'missing') return clearPolling()
      if (result === 'loaded') {
        failures = 0
      } else {
        needsFreshWorkout = true
        failures++
        if (failures >= MAX_WORKOUT_FAILURES) {
          workoutPoll.stop()
          if (!runPoll.isActive()) clearPolling()
        }
      }
    }

    const checkWorkout = async (resumed: boolean) => {
      if (!resumed && !needsFreshWorkout && checkStructureWaitTimeout()) {
        pollError.value = t.value('planned_no_generation')
        clearPolling()
        return
      }

      await readWorkout()
      if (!isSuperseded() && !needsFreshWorkout && !isWorkoutPending() && !runPoll.isActive()) {
        clearPolling()
      }
    }

    if (hasWorkout) {
      await readWorkout()
      if (isSuperseded() || !isPolling.value) return
    }

    if (hasRun && runOverAt === null) {
      runPoll.start(async () => {
        await fetchRunStatus()
        if (isSuperseded() || !isPolling.value || runOverAt === null) return

        runPoll.stop()
        if (!hasWorkout) return clearPolling()
        if (runStatus.value === 'COMPLETED') {
          failures = 0
          needsFreshWorkout = true
          if (!workoutPoll.isActive()) workoutPoll.start(checkWorkout, 4000)
        }
        if (workoutPoll.isActive()) await workoutPoll.refresh()
        else clearPolling()
      }, 3000)
    }

    if (hasWorkout && (needsFreshWorkout || isWorkoutPending() || runPoll.isActive())) {
      workoutPoll.start(checkWorkout, 4000)
    }

    if (!workoutPoll.isActive() && !runPoll.isActive()) {
      isPolling.value = false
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
    class="my-3 rounded-lg border border-default bg-muted overflow-hidden"
  >
    <button
      :aria-expanded="isExpanded"
      class="w-full px-4 py-3 flex items-start gap-3 hover:bg-elevated transition-colors"
      :class="{ 'border-b border-default': isExpanded }"
      @click="
        () => {
          void toggleExpanded()
        }
      "
    >
      <UIcon
        :name="hasVisualization ? 'i-ph-calendar-dots-bold' : 'i-ph-wrench-bold'"
        class="w-5 h-5 flex-shrink-0 mt-0.5 text-info"
      />

      <div class="flex-1 min-w-0 text-left">
        <div class="font-medium text-sm text-highlighted truncate">
          {{ plannedWorkout?.title || t('planned_operation') }}
        </div>
        <div class="text-xs text-muted mt-0.5 flex flex-wrap gap-2">
          <span v-if="displayDate">{{ displayDate }}</span>
          <span v-if="displayStartTime">{{ displayStartTime }}</span>
          <span v-if="plannedWorkout?.type">{{ activityTypeLabel(plannedWorkout.type) }}</span>
          <span v-if="plannedWorkout?.durationSec">{{
            formatDuration(plannedWorkout?.durationSec)
          }}</span>
          <span v-if="plannedWorkout?.tss">TSS {{ Math.round(plannedWorkout.tss) }}</span>
        </div>
        <div
          v-if="showStatusLine && (operationStatusText || isPolling)"
          class="text-xs mt-1"
          :class="isFailed || structureEnqueueFailed || runFailed ? 'text-error' : 'text-success'"
        >
          <span v-if="isJobRunning" class="inline-flex items-center gap-1.5">
            <UIcon name="i-ph-circle-notch-bold" class="w-3 h-3 animate-spin" />
            {{ operationStatusText || t('planned_job_running') }}
          </span>
          <span v-else>
            {{ operationStatusText || t('planned_checking') }}
          </span>
        </div>
      </div>

      <MiniWorkoutChart
        v-if="hasVisualization"
        :workout="plannedWorkout"
        :sport-settings="liveSportSettings"
        :preference="chartPreference"
        :show-cadence="true"
        class="h-7 w-24 flex-shrink-0 mt-0.5"
      />

      <UIcon
        :name="isExpanded ? 'i-ph-caret-up-bold' : 'i-ph-caret-down-bold'"
        class="w-4 h-4 text-dimmed flex-shrink-0 mt-1"
      />
    </button>

    <div v-if="isExpanded" class="p-4 space-y-3">
      <div class="flex flex-wrap gap-2">
        <UButton
          v-if="flattenedSteps.length"
          :aria-expanded="showSteps"
          size="xs"
          color="neutral"
          variant="outline"
          icon="i-ph-list-bullets-bold"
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
          :aria-expanded="showMessages"
          size="xs"
          color="neutral"
          variant="outline"
          icon="i-ph-chat-circle-dots-bold"
          @click="
            () => {
              showMessages = !showMessages
            }
          "
        >
          {{ showMessages ? t('planned_hide_cues') : t('planned_show_cues') }}
        </UButton>
        <UButton
          :aria-expanded="showRaw"
          size="xs"
          color="neutral"
          variant="outline"
          icon="i-ph-code-block-bold"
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
          variant="outline"
          icon="i-ph-arrow-square-out-bold"
        >
          {{ t('planned_open') }}
        </UButton>
      </div>

      <div v-if="pollError" class="rounded bg-error/10 p-2 text-xs text-error">
        {{ pollError }}
      </div>

      <div
        v-if="generationWarningIssues.length"
        class="rounded bg-warning/5 p-3 text-xs text-warning space-y-2"
      >
        <div class="font-semibold">{{ t('planned_target_warning') }}</div>
        <p>
          {{ t('planned_warning_intro') }}
          {{ generationWarningIssues.join(' ') }}
        </p>
      </div>

      <div v-if="showSteps && flattenedSteps.length" class="divide-y divide-default">
        <div
          v-for="(step, index) in flattenedSteps"
          :key="`step-${index}`"
          class="py-3 first:pt-0 last:pb-0"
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
        :planned-workout="plannedWorkout"
        :sport-settings="liveSportSettings"
      />

      <div v-if="showRaw" class="max-h-80 overflow-y-auto">
        <pre
          class="text-xs text-toned overflow-x-auto whitespace-pre-wrap break-words"
        ><code>{{ formatJson(rawPayload) }}</code></pre>
      </div>
    </div>
  </div>
</template>
