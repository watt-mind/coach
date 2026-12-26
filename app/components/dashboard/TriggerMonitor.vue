<template>
  <div
    v-if="modelValue"
    class="fixed bottom-[calc(1rem+var(--tab-bar,0px))] right-4 z-50 w-80 sm:w-96 shadow-xl"
  >
    <UCard :ui="{ body: 'p-0', header: 'p-3' }">
      <template #header>
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <UIcon name="i-ph-queue-bold" class="w-5 h-5 text-highlighted" />
            <div class="flex items-center gap-1.5">
              <h3 class="text-base font-semibold text-highlighted">
                {{ t('trigger_monitor_header') }}
              </h3>
              <UTooltip
                :text="
                  isConnected ? t('trigger_monitor_connected') : t('trigger_monitor_disconnected')
                "
              >
                <div
                  class="w-2 h-2 rounded-full shrink-0 cursor-help"
                  :class="isConnected ? 'bg-success' : 'bg-error'"
                />
              </UTooltip>
            </div>
            <UBadge v-if="activeCount > 0" size="xs" color="primary" variant="subtle">
              {{ t('trigger_monitor_running', { count: activeCount }) }}
            </UBadge>
          </div>
          <div class="flex items-center gap-1">
            <UButton
              :aria-label="$t({ key: 'a11y_refresh', ns: 'common' })"
              color="neutral"
              variant="ghost"
              size="xs"
              icon="i-ph-arrows-clockwise-bold"
              :loading="isLoading"
              @click="
                () => {
                  void refresh()
                }
              "
            />
            <UButton
              :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
              color="neutral"
              variant="ghost"
              size="xs"
              icon="i-ph-x-bold"
              @click="
                () => {
                  void close()
                }
              "
            />
          </div>
        </div>
      </template>

      <div class="max-h-96 overflow-y-auto flex flex-col">
        <div v-if="displayedRuns.length === 0" class="p-4 text-center text-muted text-sm">
          {{ t('trigger_monitor_empty') }}
        </div>

        <div v-else class="divide-y divide-default">
          <div
            v-for="run in displayedRuns"
            :key="run.id"
            class="p-3 hover:bg-muted transition-colors group relative"
          >
            <div class="flex items-start justify-between mb-1">
              <div class="flex items-center gap-2 min-w-0">
                <UIcon
                  v-if="isRunning(run.status)"
                  name="i-ph-circle-notch-bold"
                  class="w-4 h-4 animate-spin text-muted shrink-0"
                />
                <UIcon
                  v-else-if="run.status === 'COMPLETED'"
                  name="i-ph-check-circle-bold"
                  class="w-4 h-4 text-success shrink-0"
                />
                <UIcon
                  v-else-if="run.status === 'FAILED'"
                  name="i-ph-x-circle-bold"
                  class="w-4 h-4 text-error shrink-0"
                />
                <UIcon v-else name="i-ph-clock-bold" class="w-4 h-4 text-dimmed shrink-0" />
                <span class="font-medium text-sm truncate">
                  {{ formatTaskName(run.taskIdentifier) }}
                </span>
              </div>

              <!-- Status Badge (Hidden on hover if running) -->
              <div :class="{ 'group-hover:opacity-0 transition-opacity': isRunning(run.status) }">
                <Transition mode="out-in" name="slide-fade">
                  <UBadge
                    :key="run.status"
                    :color="getStatusColor(run.status)"
                    size="xs"
                    variant="soft"
                  >
                    {{ t(backgroundTaskStatusKey(run.status)) }}
                  </UBadge>
                </Transition>
              </div>

              <!-- Cancel Button (Shown on hover if running) -->
              <div
                v-if="isRunning(run.status)"
                class="absolute right-3 top-3 opacity-0 group-hover:opacity-100 transition-opacity"
              >
                <UTooltip :text="t('trigger_monitor_stop_task')">
                  <UButton
                    :aria-label="t('trigger_monitor_stop_task')"
                    color="error"
                    variant="soft"
                    size="xs"
                    icon="i-ph-square-bold"
                    :loading="cancellingId === run.id"
                    @click="
                      () => {
                        void stopRun(run.id)
                      }
                    "
                  />
                </UTooltip>
              </div>
            </div>

            <div class="mt-1 flex items-center gap-2 pl-6 text-xs text-muted">
              <span>{{ formatTime(run.startedAt) }}</span>
              <span>{{ formatDuration(run) }}</span>
            </div>

            <!-- Error Message -->
            <div
              v-if="run.error"
              class="mt-2 text-xs text-error bg-error/10 p-2 rounded break-words"
            >
              {{ run.error.message || t('trigger_monitor_unknown_error') }}
            </div>
          </div>
        </div>

        <div v-if="hasMoreHistory" class="p-2 text-center border-t border-default">
          <UButton
            variant="ghost"
            size="xs"
            color="neutral"
            @click="
              () => {
                void loadMore()
              }
            "
          >
            {{ t('trigger_monitor_load_more') }}
          </UButton>
        </div>
      </div>
    </UCard>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { useIntervalFn, useNow } from '@vueuse/core'
  import type { TriggerRun } from '~/utils/user-runs-client'
  import { ACTIVE_STATUSES } from '~/utils/user-runs-client'
  import { backgroundTaskLabel, backgroundTaskStatusKey } from '~/utils/background-task-label'

  const { t } = useTranslate('dashboard')
  const STALE_ACTIVE_RUN_MS = 60 * 60 * 1000

  const props = defineProps<{
    modelValue: boolean
  }>()

  const emit = defineEmits(['update:modelValue'])

  const { runs, refresh, isLoading, cancelRun, isConnected } = useUserRuns()
  const { formatDate } = useFormat()
  const {
    now,
    pause: pauseNow,
    resume: resumeNow
  } = useNow({ controls: true, scheduler: (cb) => useIntervalFn(cb, 1000) })
  const cancellingId = ref<string | null>(null)

  const isRunning = (status: string) => {
    return ACTIVE_STATUSES.includes(status)
  }

  const isStaleActiveRun = (run: TriggerRun) => {
    if (!isRunning(run.status) || !run.startedAt) return false

    const startedAt = new Date(run.startedAt).getTime()
    if (Number.isNaN(startedAt)) return false

    return now.value.getTime() - startedAt > STALE_ACTIVE_RUN_MS
  }

  const visibleRuns = computed(() => runs.value.filter((run) => !isStaleActiveRun(run)))

  const activeCount = computed(
    () => visibleRuns.value.filter((run) => ACTIVE_STATUSES.includes(run.status)).length
  )

  watch(
    () => props.modelValue && activeCount.value > 0,
    (shouldTick) => {
      if (shouldTick) {
        now.value = new Date()
        resumeNow()
      } else {
        pauseNow()
      }
    },
    { immediate: true }
  )

  // Initialize based on current state to prevent flash
  const historyLimit = ref(activeCount.value > 0 ? 0 : 5)

  const displayedRuns = computed(() => {
    const active: any[] = []
    const history: any[] = []

    // Runs are already sorted by date desc from the store
    visibleRuns.value.forEach((run) => {
      if (isRunning(run.status)) {
        active.push(run)
      } else {
        history.push(run)
      }
    })

    return [...active, ...history.slice(0, historyLimit.value)]
  })

  const hasMoreHistory = computed(() => {
    const historyCount = visibleRuns.value.filter((run) => !isRunning(run.status)).length
    return historyCount > historyLimit.value
  })

  const loadMore = () => {
    historyLimit.value += 10
  }

  // Handle open/close and refresh logic
  watch(
    () => props.modelValue,
    async (isOpen) => {
      if (isOpen) {
        now.value = new Date()
        // Set initial state immediately based on current store data
        // This prevents the "flash" of history while the refresh happens
        if (activeCount.value > 0) {
          historyLimit.value = 0
        } else {
          historyLimit.value = 5
        }

        // Force refresh from API to ensure we have latest state
        await refresh()

        // Re-evaluate after refresh in case status changed
        if (activeCount.value > 0) {
          historyLimit.value = 0
        }
      }
    },
    { immediate: true }
  )

  const close = () => {
    emit('update:modelValue', false)
  }

  const stopRun = async (runId: string) => {
    cancellingId.value = runId
    try {
      await cancelRun(runId)
    } catch (e) {
      // Error handled in composable but we could show a toast here
    } finally {
      cancellingId.value = null
    }
  }

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'EXECUTING':
        return 'primary'
      case 'QUEUED':
        return 'warning'
      case 'REATTEMPTING':
        return 'warning'
      case 'WAITING_FOR_DEPLOY':
        return 'warning'
      case 'PENDING_VERSION':
        return 'warning'
      case 'FROZEN':
        return 'neutral'
      case 'DELAYED':
        return 'neutral'
      case 'COMPLETED':
        return 'success'
      case 'FAILED':
        return 'error'
      case 'CANCELED':
        return 'neutral'
      case 'TIMED_OUT':
        return 'error'
      case 'CRASHED':
        return 'error'
      case 'SYSTEM_FAILURE':
        return 'error'
      default:
        return 'neutral'
    }
  }

  const formatTaskName = (id: string) => {
    const { key, service } = backgroundTaskLabel(id)
    return service ? t.value(key, { service }) : t.value(key)
  }

  const formatTime = (isoString: string) => {
    if (!isoString) return ''
    return formatDate(isoString, 'h:mm a')
  }

  const formatDuration = (run: any) => {
    if (!run.startedAt) return ''

    const start = new Date(run.startedAt).getTime()
    let end = now.value.getTime()

    if (run.finishedAt) {
      end = new Date(run.finishedAt).getTime()
    } else if (!isRunning(run.status)) {
      // If not running but no finishedAt (e.g. initial load completed run),
      // maybe we shouldn't show duration or it's unknown.
      // Ideally we have finishedAt.
      return ''
    }

    const diff = Math.max(0, end - start)
    const seconds = Math.floor(diff / 1000)

    if (seconds < 60) return `${seconds}s`
    const minutes = Math.floor(seconds / 60)
    return `${minutes}m ${seconds % 60}s`
  }
</script>

<style scoped>
  .slide-fade-enter-active,
  .slide-fade-leave-active {
    transition: all 0.3s ease;
  }

  .slide-fade-enter-from {
    opacity: 0;
    transform: translateY(-10px);
  }

  .slide-fade-leave-to {
    opacity: 0;
    transform: translateY(10px);
  }
</style>
