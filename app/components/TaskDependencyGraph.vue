<template>
  <div class="bg-white dark:bg-gray-800 rounded-lg shadow p-6">
    <div class="mb-6">
      <div class="flex items-center justify-between mb-4">
        <div>
          <h2 class="text-xl font-semibold text-gray-900 dark:text-white">
            {{ t('task_graph_title') }}
          </h2>
          <p class="text-sm text-gray-600 dark:text-gray-400 mt-1">
            {{ t('task_graph_subtitle') }}
          </p>
        </div>

        <div class="flex items-center gap-3">
          <p class="text-xs text-gray-600 dark:text-gray-400">{{ t('task_graph_hint') }}</p>
          <button
            :disabled="isRunning"
            class="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-400 text-white font-semibold rounded-lg transition-colors flex items-center gap-2"
            @click="
              () => {
                void syncAllCategories()
              }
            "
          >
            <svg
              v-if="isRunning"
              class="animate-spin h-5 w-5"
              xmlns="http://www.w3.org/2000/svg"
              fill="none"
              viewBox="0 0 24 24"
            >
              <circle
                class="opacity-25"
                cx="12"
                cy="12"
                r="10"
                stroke="currentColor"
                stroke-width="4"
              />
              <path
                class="opacity-75"
                fill="currentColor"
                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
              />
            </svg>
            <span v-if="isRunning">{{ t('task_graph_running_dots') }}</span>
            <span v-else>{{ t('task_graph_run_all') }}</span>
          </button>
        </div>
      </div>

      <!-- Overall Progress Bar -->
      <div v-if="isRunning || overallProgress > 0" class="mb-4">
        <div class="flex justify-between text-sm text-gray-600 dark:text-gray-400 mb-2">
          <span>{{ currentPhaseLabel }}</span>
          <span>{{ overallProgress }}%</span>
        </div>
        <div class="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-2">
          <div
            class="bg-blue-600 h-2 rounded-full transition-all duration-500"
            :style="{ width: overallProgress + '%' }"
          />
        </div>
      </div>

      <!-- Error Display -->
      <div
        v-if="errorMessage"
        class="mb-4 p-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg"
      >
        <div class="flex items-start gap-2">
          <svg
            class="w-5 h-5 text-red-600 dark:text-red-400 mt-0.5"
            fill="currentColor"
            viewBox="0 0 20 20"
          >
            <path
              fill-rule="evenodd"
              d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z"
              clip-rule="evenodd"
            />
          </svg>
          <div class="flex-1">
            <p class="text-sm font-medium text-red-800 dark:text-red-200">
              {{ t('task_graph_error_heading') }}
            </p>
            <p class="text-sm text-red-700 dark:text-red-300 mt-1">{{ errorMessage }}</p>
          </div>
        </div>
      </div>
    </div>

    <!-- Task Groups by Category -->
    <div class="space-y-6">
      <div
        v-for="category in categories"
        :key="category.id"
        class="border border-gray-200 dark:border-gray-700 rounded-lg overflow-hidden"
      >
        <div
          class="bg-gray-50 dark:bg-gray-900 px-4 py-3 border-b border-gray-200 dark:border-gray-700"
        >
          <div class="flex items-center justify-between">
            <div>
              <h3 class="text-sm font-semibold text-gray-900 dark:text-white">
                {{ category.icon }} {{ t(`task_graph_cat_${category.id}`) }}
              </h3>
              <p class="text-xs text-gray-600 dark:text-gray-400 mt-0.5">
                {{ t(`task_graph_cat_${category.id}_desc`) }}
              </p>
            </div>
            <div class="flex items-center gap-2">
              <span class="text-xs text-gray-500 dark:text-gray-400">
                {{ getCategoryProgress(category.id) }}
              </span>
              <button
                v-if="
                  getCategoryStatus(category.id) === 'Pending' ||
                  getCategoryStatus(category.id) === 'Outdated'
                "
                :disabled="isRunning"
                :class="[
                  getCategoryStatusClass(category.id),
                  'cursor-pointer hover:opacity-80 transition-opacity disabled:cursor-not-allowed'
                ]"
                :title="
                  t('task_graph_run_category', { category: t(`task_graph_cat_${category.id}`) })
                "
                @click="
                  () => {
                    void runCategoryTasks(category.id)
                  }
                "
              >
                {{ statusLabel(getCategoryStatus(category.id)) }}
              </button>
              <div v-else :class="getCategoryStatusClass(category.id)">
                {{ statusLabel(getCategoryStatus(category.id)) }}
              </div>
            </div>
          </div>
        </div>

        <div class="p-4 space-y-3">
          <div
            v-for="task in getTasksByCategory(category.id)"
            :key="task.id"
            class="border border-gray-200 dark:border-gray-700 rounded-lg p-3 hover:border-gray-300 dark:hover:border-gray-600 transition-colors"
          >
            <div class="flex items-start gap-3">
              <!-- Status Icon (Clickable for pending tasks) -->
              <div class="flex-shrink-0 mt-1">
                <div
                  v-if="getTaskState(task.id)?.status === 'completed'"
                  class="w-6 h-6 rounded-full bg-green-100 dark:bg-green-900 flex items-center justify-center"
                >
                  <svg
                    class="w-4 h-4 text-green-600 dark:text-green-400"
                    fill="currentColor"
                    viewBox="0 0 20 20"
                  >
                    <path
                      fill-rule="evenodd"
                      d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                      clip-rule="evenodd"
                    />
                  </svg>
                </div>
                <div
                  v-else-if="getTaskState(task.id)?.status === 'running'"
                  class="w-6 h-6 rounded-full bg-blue-100 dark:bg-blue-900 flex items-center justify-center"
                >
                  <svg
                    class="animate-spin w-4 h-4 text-blue-600 dark:text-blue-400"
                    fill="none"
                    viewBox="0 0 24 24"
                  >
                    <circle
                      class="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      stroke-width="4"
                    />
                    <path
                      class="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                    />
                  </svg>
                </div>
                <div
                  v-else-if="getTaskState(task.id)?.status === 'failed'"
                  class="w-6 h-6 rounded-full bg-red-100 dark:bg-red-900 flex items-center justify-center"
                >
                  <svg
                    class="w-4 h-4 text-red-600 dark:text-red-400"
                    fill="currentColor"
                    viewBox="0 0 20 20"
                  >
                    <path
                      fill-rule="evenodd"
                      d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z"
                      clip-rule="evenodd"
                    />
                  </svg>
                </div>
                <button
                  v-else
                  :disabled="isRunning"
                  class="w-6 h-6 rounded-full bg-gray-100 dark:bg-gray-700 hover:bg-blue-100 dark:hover:bg-blue-900 flex items-center justify-center transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                  :title="t('task_graph_run_task', { task: taskName(task.id) })"
                  @click="
                    () => {
                      void triggerSingleTask(task.id)
                    }
                  "
                >
                  <div class="w-3 h-3 rounded-full border-2 border-gray-400 dark:border-gray-500" />
                </button>
              </div>

              <!-- Task Info -->
              <div class="flex-1 min-w-0">
                <div class="flex items-center justify-between gap-2">
                  <h4 class="text-sm font-medium text-gray-900 dark:text-white">
                    {{ taskName(task.id) }}
                  </h4>
                  <button
                    v-if="
                      getTaskStatusLabel(task.id) === 'Pending' ||
                      getTaskStatusLabel(task.id) === 'Outdated'
                    "
                    :disabled="isRunning"
                    :class="[
                      getTaskStatusBadgeClass(task.id),
                      'cursor-pointer hover:opacity-80 transition-opacity disabled:cursor-not-allowed'
                    ]"
                    :title="t('task_graph_run_task', { task: taskName(task.id) })"
                    @click="
                      () => {
                        void triggerSingleTask(task.id)
                      }
                    "
                  >
                    {{ statusLabel(getTaskStatusLabel(task.id)) }}
                  </button>
                  <span v-else :class="getTaskStatusBadgeClass(task.id)">
                    {{ statusLabel(getTaskStatusLabel(task.id)) }}
                  </span>
                </div>
                <p class="text-xs text-gray-600 dark:text-gray-400 mt-1">
                  {{ t(`task_graph_task_${task.id}_desc`) }}
                </p>

                <!-- Additional Task Info -->
                <div v-if="Object.keys(taskMetadata).length > 0" class="mt-2 flex flex-wrap gap-2">
                  <template v-if="getTaskMetadata(task.id)">
                    <!-- For deduplication task, show duplicate count -->
                    <span
                      v-if="
                        task.id === 'deduplicate-workouts' &&
                        getTaskMetadata(task.id)!.duplicateCount !== undefined
                      "
                      class="text-xs bg-orange-100 dark:bg-orange-900/30 text-orange-800 dark:text-orange-200 px-2 py-0.5 rounded"
                    >
                      {{
                        t('task_graph_duplicates', {
                          count: getTaskMetadata(task.id)!.duplicateCount
                        })
                      }}
                    </span>
                    <!-- For analysis tasks, always show pending count (highlight when > 0) -->
                    <span
                      v-else-if="getTaskMetadata(task.id)!.pendingCount !== undefined"
                      :class="[
                        getTaskMetadata(task.id)!.pendingCount! > 0
                          ? 'bg-yellow-100 dark:bg-yellow-900/30 text-yellow-800 dark:text-yellow-200'
                          : 'bg-green-100 dark:bg-green-900/30 text-green-800 dark:text-green-200',
                        'text-xs px-2 py-0.5 rounded'
                      ]"
                    >
                      {{
                        t('task_graph_pending_count', {
                          count: getTaskMetadata(task.id)!.pendingCount
                        })
                      }}
                    </span>
                    <span
                      v-if="getTaskMetadata(task.id)!.lastSync"
                      class="text-xs bg-blue-100 dark:bg-blue-900/30 text-blue-800 dark:text-blue-200 px-2 py-0.5 rounded"
                    >
                      {{
                        t('task_graph_last', {
                          time: formatRelativeTime(getTaskMetadata(task.id)!.lastSync!)
                        })
                      }}
                    </span>
                    <span
                      v-if="
                        getTaskMetadata(task.id)!.totalCount !== undefined &&
                        getTaskMetadata(task.id)!.totalCount! > 0
                      "
                      class="text-xs bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 px-2 py-0.5 rounded"
                    >
                      {{ t('task_graph_total', { count: getTaskMetadata(task.id)!.totalCount }) }}
                    </span>
                  </template>
                </div>

                <!-- Dependencies -->
                <div
                  v-if="task.dependsOn.length > 0"
                  class="mt-2 flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400"
                >
                  <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      stroke-width="2"
                      d="M13 7l5 5m0 0l-5 5m5-5H6"
                    />
                  </svg>
                  <span>{{ t('task_graph_requires') }}</span>
                  <span class="font-medium">
                    {{ task.dependsOn.map((id: string) => taskName(id)).join(', ') }}
                  </span>
                </div>

                <!-- Progress Bar for Running Tasks -->
                <div v-if="getTaskState(task.id)?.status === 'running'" class="mt-2">
                  <div class="flex justify-between text-xs text-gray-600 dark:text-gray-400 mb-1">
                    <span>{{ getTaskState(task.id)?.message || t('task_graph_processing') }}</span>
                    <span>{{ getTaskState(task.id)?.progress || 0 }}%</span>
                  </div>
                  <div class="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-1.5">
                    <div
                      class="bg-blue-600 h-1.5 rounded-full transition-all duration-300"
                      :style="{ width: (getTaskState(task.id)?.progress || 0) + '%' }"
                    />
                  </div>
                </div>

                <!-- Error Message -->
                <div
                  v-if="getTaskState(task.id)?.error"
                  class="mt-2 text-xs text-red-600 dark:text-red-400"
                >
                  {{ t('task_graph_error', { message: getTaskState(task.id)?.error }) }}
                </div>

                <!-- Timestamp -->
                <div
                  v-if="getTaskState(task.id)?.endTime"
                  class="mt-1 text-xs text-gray-500 dark:text-gray-400"
                >
                  <span v-if="getTaskState(task.id)?.status === 'completed'">
                    {{
                      t('task_graph_completed_at', {
                        time: formatTime(getTaskState(task.id)!.endTime!)
                      })
                    }}
                  </span>
                  <span v-else-if="getTaskState(task.id)?.status === 'failed'">
                    {{
                      t('task_graph_failed_at', {
                        time: formatTime(getTaskState(task.id)!.endTime!)
                      })
                    }}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { ref, computed, onMounted, onUnmounted } from 'vue'
  import {
    TASK_DEPENDENCIES,
    type TaskExecutionState,
    type TaskDefinition,
    calculateOverallProgress
  } from '~/types/task-dependencies'

  const { t } = useTranslate('dashboard')

  const toast = useToast()
  const userStore = useUserStore()
  const { formatDate: baseFormatDate } = useFormat()
  const { formatRelative: baseFormatRelativeTime } = useCoachingRelativeTime()

  // State
  const taskStates = ref<Record<string, TaskExecutionState>>({})
  const isRunning = ref(false)
  const overallProgress = ref(0)
  const currentPhase = ref('')
  const errorMessage = ref('')
  const eventSource = ref<EventSource | null>(null)
  const taskMetadata = ref<
    Record<
      string,
      {
        pendingCount?: number
        totalCount?: number
        lastSync?: Date
        duplicateCount?: number
        isUpToDate?: boolean
      }
    >
  >({})

  // Categories configuration
  const categories = [
    {
      id: 'ingestion',
      icon: '📥'
    },
    {
      id: 'cleanup',
      icon: '🧹'
    },
    {
      id: 'analysis',
      icon: '🤖'
    },
    {
      id: 'profile',
      icon: '👤'
    },
    {
      id: 'reports',
      icon: '📊'
    },
    {
      id: 'planning',
      icon: '📅'
    },
    {
      id: 'insights',
      icon: '💡'
    }
  ]

  const currentPhaseLabel = computed(() => {
    if (!isRunning.value) return ''

    const runningTasks = Object.values(taskStates.value).filter((t) => t.status === 'running')
    if (runningTasks.length > 0) {
      const taskIds = runningTasks.map((t) => t.taskId)
      const taskNames = taskIds.map((id) => taskName(id))
      return t.value('task_graph_running_names', { names: taskNames.join(', ') })
    }

    return currentPhase.value || t.value('task_graph_preparing')
  })

  // Helper functions
  function getTasksByCategory(categoryId: string): TaskDefinition[] {
    return Object.values(TASK_DEPENDENCIES).filter(
      (task: TaskDefinition) => task.category === categoryId
    )
  }

  function getTaskState(taskId: string): TaskExecutionState | undefined {
    return taskStates.value[taskId]
  }

  function getTaskName(taskId: string): string {
    return TASK_DEPENDENCIES[taskId]?.name || taskId
  }

  function taskName(taskId: string): string {
    return TASK_DEPENDENCIES[taskId] ? t.value(`task_graph_task_${taskId}`) : taskId
  }

  // Status values drive the logic; only their display is translated.
  function statusLabel(status: string): string {
    return t.value(`task_graph_status_${status.toLowerCase().replaceAll(' ', '_')}`)
  }

  function getTaskStatusLabel(taskId: string): string {
    const state = taskStates.value[taskId]
    const metadata = taskMetadata.value[taskId]

    // If task is actively running or just completed in this session
    if (state) {
      switch (state.status) {
        case 'completed':
          return 'Completed'
        case 'running':
          return 'Running'
        case 'failed':
          return 'Failed'
        case 'skipped':
          return 'Skipped'
        default:
          break
      }
    }

    // Check if task is up to date based on metadata
    if (metadata?.isUpToDate) {
      return 'Completed'
    }

    // Check for outdated status
    if (metadata?.lastSync) {
      return 'Outdated'
    }

    if (taskId === 'analyze-workouts' || taskId === 'analyze-nutrition') {
      return 'Analyze Last 10'
    }

    return 'Pending'
  }

  function getTaskStatusBadgeClass(taskId: string): string {
    const state = taskStates.value[taskId]
    const metadata = taskMetadata.value[taskId]
    const baseClass = 'px-2 py-1 rounded text-xs font-medium whitespace-nowrap'

    // If task is actively running or just completed in this session
    if (state) {
      switch (state.status) {
        case 'completed':
          return `${baseClass} bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200`
        case 'running':
          return `${baseClass} bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200`
        case 'failed':
          return `${baseClass} bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200`
        case 'skipped':
          return `${baseClass} bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200`
        default:
          break
      }
    }

    // Check if task is up to date - show as completed (green)
    if (metadata?.isUpToDate) {
      return `${baseClass} bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200`
    }

    // Check for outdated status - show as warning (orange)
    if (metadata?.lastSync) {
      return `${baseClass} bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-200`
    }

    // Default pending state
    return `${baseClass} bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300`
  }

  function getCategoryProgress(categoryId: string): string {
    const tasks = getTasksByCategory(categoryId)
    const completed = tasks.filter((t) => {
      // Count as completed if actively completed in this session
      if (taskStates.value[t.id]?.status === 'completed') {
        return true
      }
      // Or if task is up to date based on metadata
      const metadata = taskMetadata.value[t.id]
      return metadata?.isUpToDate === true
    }).length
    return `${completed}/${tasks.length}`
  }

  function getCategoryStatus(categoryId: string): string {
    const tasks = getTasksByCategory(categoryId)

    // Check active task states first
    const states = tasks.map((t) => taskStates.value[t.id]?.status)
    if (states.some((s) => s === 'running')) return 'Running'
    if (states.some((s) => s === 'failed')) return 'Failed'
    if (states.every((s) => s === 'completed')) return 'Complete'

    // Check metadata-based status
    const allUpToDate = tasks.every((t) => {
      const metadata = taskMetadata.value[t.id]
      return metadata?.isUpToDate === true
    })

    if (allUpToDate && tasks.length > 0) return 'Complete'

    const anyOutdated = tasks.some((t) => {
      const metadata = taskMetadata.value[t.id]
      return metadata?.lastSync && !metadata?.isUpToDate
    })

    if (anyOutdated) return 'Outdated'

    return 'Pending'
  }

  function getCategoryStatusClass(categoryId: string): string {
    const status = getCategoryStatus(categoryId)
    const baseClass = 'px-2 py-1 rounded text-xs font-medium'

    switch (status) {
      case 'Complete':
        return `${baseClass} bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200`
      case 'Running':
        return `${baseClass} bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200`
      case 'Failed':
        return `${baseClass} bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200`
      case 'Outdated':
        return `${baseClass} bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-200`
      default:
        return `${baseClass} bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300`
    }
  }

  function formatTime(date: Date): string {
    return baseFormatRelativeTime(date)
  }

  function formatRelativeTime(date: Date | string): string {
    return baseFormatRelativeTime(date)
  }

  function getTaskMetadata(taskId: string) {
    return taskMetadata.value[taskId]
  }

  async function fetchTaskMetadata() {
    try {
      const response = await $fetch<any, string & {}>('/api/orchestrate/metadata')

      // Convert date strings to Date objects
      const metadata = response.metadata || {}
      for (const taskId in metadata) {
        if (metadata[taskId].lastSync) {
          metadata[taskId].lastSync = new Date(metadata[taskId].lastSync)
        }
      }

      taskMetadata.value = metadata
    } catch (error) {
      console.error('Error fetching task metadata:', error)
    }
  }

  // Run all tasks in a category
  async function runCategoryTasks(categoryId: string) {
    if (isRunning.value) return

    const tasks = getTasksByCategory(categoryId)
    const pendingTasks = tasks.filter(
      (t) => !getTaskState(t.id) || getTaskState(t.id)?.status === 'pending'
    )

    if (pendingTasks.length === 0) {
      toast.add({
        title: t.value('task_graph_toast_none_title'),
        description: t.value('task_graph_toast_none_desc'),
        color: 'info',
        icon: 'i-heroicons-information-circle'
      })
      return
    }

    isRunning.value = true

    toast.add({
      title: t.value('task_graph_toast_category_title'),
      description: t.value('task_graph_toast_category_desc', { count: pendingTasks.length }),
      color: 'info',
      icon: 'i-heroicons-play'
    })

    // Run all pending tasks in parallel
    const promises = pendingTasks.map((task) => triggerSingleTask(task.id, false))
    await Promise.allSettled(promises)

    isRunning.value = false

    toast.add({
      title: t.value('task_graph_toast_category_done_title'),
      description: t.value('task_graph_toast_category_done_desc', { count: pendingTasks.length }),
      color: 'success',
      icon: 'i-heroicons-check-badge'
    })
  }

  // Run all categories sequentially
  async function syncAllCategories() {
    if (isRunning.value) return

    isRunning.value = true

    toast.add({
      title: t.value('task_graph_toast_full_title'),
      description: t.value('task_graph_toast_full_desc'),
      color: 'info',
      icon: 'i-heroicons-play'
    })

    // Run categories in order
    for (const category of categories) {
      await runCategoryTasks(category.id)
    }

    isRunning.value = false

    toast.add({
      title: t.value('task_graph_toast_full_done_title'),
      description: t.value('task_graph_toast_full_done_desc'),
      color: 'success',
      icon: 'i-heroicons-check-badge'
    })
  }

  // Trigger a single task
  async function triggerSingleTask(taskId: string, showToast = true) {
    if (isRunning.value && showToast) return

    const task = TASK_DEPENDENCIES[taskId]
    if (!task) return

    try {
      // Set task as running
      taskStates.value[taskId] = {
        taskId,
        status: 'running',
        startTime: new Date(),
        progress: 0
      }

      if (showToast) {
        toast.add({
          title: t.value('task_graph_toast_start_title'),
          description: t.value('task_graph_running_names', { names: taskName(taskId) }),
          color: 'info',
          icon: 'i-heroicons-play'
        })
      }

      let result

      // Execute task based on type
      if (task.endpoint) {
        if (task.category === 'ingestion') {
          // Sync integration
          const provider = taskId.replace('ingest-', '')
          result = await $fetch<any, string & {}>(task.endpoint, {
            method: 'POST',
            body: { provider }
          })
        } else if (task.category === 'analysis') {
          // Analysis tasks
          result = await $fetch<any, string & {}>(task.endpoint, {
            method: 'POST'
          })
        } else {
          // Generation tasks (profile, reports, plans)
          result = await $fetch<any, string & {}>(task.endpoint, {
            method: 'POST'
          })
        }
      }

      // Update state to completed
      taskStates.value[taskId] = {
        taskId,
        status: 'completed',
        startTime: taskStates.value[taskId].startTime,
        endTime: new Date(),
        progress: 100,
        result
      }

      if (showToast) {
        toast.add({
          title: t.value('task_graph_toast_done_title'),
          description: t.value('task_graph_toast_done_desc', { task: taskName(taskId) }),
          color: 'success',
          icon: 'i-heroicons-check-badge'
        })
      }

      // Refresh metadata to show updated counts
      await fetchTaskMetadata()
    } catch (error: any) {
      console.error(`Task ${taskId} failed:`, error)

      taskStates.value[taskId] = {
        taskId,
        status: 'failed',
        startTime: taskStates.value[taskId]?.startTime,
        endTime: new Date(),
        error: error.data?.message || error.message || t.value('task_graph_execution_failed')
      }

      if (showToast) {
        toast.add({
          title: t.value('task_graph_toast_task_failed_title'),
          description:
            error.data?.message ||
            error.message ||
            t.value('task_graph_toast_task_failed_desc', { task: taskName(taskId) }),
          color: 'error',
          icon: 'i-heroicons-exclamation-circle'
        })
      }
    }
  }

  // Start full sync
  async function startFullSync() {
    if (isRunning.value) return

    try {
      isRunning.value = true
      errorMessage.value = ''
      overallProgress.value = 0

      // Initialize all tasks as pending
      const initialStates: Record<string, TaskExecutionState> = {}
      Object.keys(TASK_DEPENDENCIES).forEach((taskId) => {
        initialStates[taskId] = {
          taskId,
          status: 'pending'
        }
      })
      taskStates.value = initialStates

      toast.add({
        title: t.value('task_graph_toast_data_title'),
        description: t.value('task_graph_toast_data_desc'),
        color: 'info',
        icon: 'i-heroicons-information-circle'
      })

      // Connect to SSE endpoint for real-time updates
      connectToProgressStream()

      // Trigger the orchestrated sync
      const response = await $fetch<any, string & {}>('/api/orchestrate/full-sync', {
        method: 'POST'
      })

      if (!response.success) {
        throw new Error(response.error || t.value('task_graph_sync_start_failed'))
      }
    } catch (error: any) {
      console.error('Error starting full sync:', error)
      errorMessage.value =
        error.data?.message || error.message || t.value('task_graph_sync_start_failed')
      isRunning.value = false

      toast.add({
        title: t.value('task_graph_toast_sync_failed_title'),
        description: errorMessage.value,
        color: 'error',
        icon: 'i-heroicons-exclamation-circle'
      })
    }
  }

  // Connect to progress stream
  function connectToProgressStream() {
    if (eventSource.value) {
      eventSource.value.close()
    }

    eventSource.value = new EventSource('/api/orchestrate/progress')

    eventSource.value.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data)

        if (data.type === 'task_update') {
          // Update specific task state
          taskStates.value[data.taskId] = {
            ...taskStates.value[data.taskId],
            ...data.state
          }
        } else if (data.type === 'progress') {
          overallProgress.value = data.progress
          currentPhase.value = data.phase || ''
        } else if (data.type === 'complete') {
          isRunning.value = false
          overallProgress.value = 100

          toast.add({
            title: t.value('task_graph_toast_sync_done_title'),
            description: t.value('task_graph_toast_sync_done_desc'),
            color: 'success',
            icon: 'i-heroicons-check-badge'
          })

          disconnectProgressStream()
        } else if (data.type === 'error') {
          errorMessage.value = data.error
          isRunning.value = false

          toast.add({
            title: t.value('task_graph_toast_sync_error_title'),
            description: data.error,
            color: 'error',
            icon: 'i-heroicons-exclamation-circle'
          })

          disconnectProgressStream()
        }
      } catch (error) {
        console.error('Error parsing SSE message:', error)
      }
    }

    eventSource.value.onerror = (error) => {
      console.error('SSE connection error:', error)
      disconnectProgressStream()
    }
  }

  function disconnectProgressStream() {
    if (eventSource.value) {
      eventSource.value.close()
      eventSource.value = null
    }
  }

  // Lifecycle
  onMounted(() => {
    fetchTaskMetadata()
  })

  onUnmounted(() => {
    disconnectProgressStream()
  })
</script>
