<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import ChatTicketPreview from '~/components/chat/ChatTicketPreview.vue'

  const { t } = useTranslate('chat')

  interface ToolCall {
    name: string
    args: Record<string, any>
    response: any
    timestamp: string
    status?: 'loading' | 'success' | 'error'
    error?: string // Add optional error field
  }

  const props = defineProps<{
    toolCall: ToolCall
  }>()

  const { formatDate } = useFormat()
  const { trackChatToolExpand } = useAnalytics()
  const isExpanded = ref(false)

  watch(isExpanded, (expanded) => {
    if (expanded) {
      trackChatToolExpand(props.toolCall.name)
    }
  })

  const supportToolNames = new Set([
    'ticket_create',
    'report_bug',
    'ticket_update',
    'ticket_comment',
    'ticket_get'
  ])

  const isSupportTicketCall = computed(() => supportToolNames.has(props.toolCall.name))

  // Format tool name for display
  const formatToolName = (name: string) => {
    return name
      .split('_')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ')
  }

  // Format timestamp
  const formatTime = (timestamp: string) => {
    return formatDate(timestamp, 'HH:mm:ss')
  }

  // Check if response has error
  const hasError = computed(() => {
    if (isCancelled.value) return false
    if (props.toolCall.status === 'error') return true
    if (props.toolCall.error) return true
    return (
      props.toolCall.response &&
      typeof props.toolCall.response === 'object' &&
      'error' in props.toolCall.response
    )
  })

  // Check if call was cancelled by user
  const isCancelled = computed(() => {
    const errorMsg = props.toolCall.error || props.toolCall.response?.error || ''
    const responseMsg =
      typeof props.toolCall.response === 'string'
        ? props.toolCall.response
        : props.toolCall.response?.message || ''

    return (
      errorMsg.toLowerCase().includes('cancelled') ||
      errorMsg.toLowerCase().includes('declined') ||
      responseMsg.toLowerCase().includes('cancelled') ||
      responseMsg.toLowerCase().includes('declined')
    )
  })

  const isLoading = computed(() => {
    if (props.toolCall.status) {
      return props.toolCall.status === 'loading'
    }
    return !props.toolCall.response && !hasError.value && !isCancelled.value
  })

  // Get icon for tool
  const getToolIcon = (name: string) => {
    const iconMap: Record<string, string> = {
      get_recent_workouts: 'i-heroicons-chart-bar',
      get_workout_details: 'i-heroicons-document-magnifying-glass',
      get_nutrition_log: 'i-heroicons-cake',
      get_wellness_metrics: 'i-heroicons-heart',
      search_workouts: 'i-heroicons-magnifying-glass',
      get_performance_metrics: 'i-heroicons-chart-pie',
      get_planned_workouts: 'i-heroicons-calendar-days',
      create_planned_workout: 'i-heroicons-plus-circle',
      update_planned_workout: 'i-heroicons-pencil-square',
      reschedule_planned_workout: 'i-heroicons-calendar-days',
      delete_planned_workout: 'i-heroicons-trash',
      get_training_availability: 'i-heroicons-clock',
      update_training_availability: 'i-heroicons-calendar',
      generate_training_plan: 'i-heroicons-sparkles',
      get_current_plan: 'i-heroicons-document-text',
      get_workout_stream: 'i-heroicons-chart-bar-square',
      create_chart: 'i-heroicons-presentation-chart-line',
      forecast_training_load: 'i-heroicons-chart-bar',
      ticket_create: 'i-heroicons-ticket',
      report_bug: 'i-heroicons-bug-ant',
      ticket_update: 'i-heroicons-pencil-square',
      ticket_comment: 'i-heroicons-chat-bubble-left-right',
      ticket_get: 'i-heroicons-clipboard-document-list'
    }
    return iconMap[name] || 'i-heroicons-wrench-screwdriver'
  }

  // Format JSON for display
  const formatJson = (obj: any) => {
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      const { _system_note, ...rest } = obj
      return JSON.stringify(rest, null, 2)
    }
    return JSON.stringify(obj, null, 2)
  }

  // Truncate response for preview
  const responsePreview = computed(() => {
    if (isLoading.value) return t.value('tool_call_executing')

    if (isCancelled.value) {
      return (
        props.toolCall.error ||
        props.toolCall.response?.error ||
        t.value('tool_call_cancelled_refine')
      )
    }

    if (hasError.value) {
      return props.toolCall.error || props.toolCall.response?.error || t.value('tool_call_failed')
    }

    const response = props.toolCall.response
    if (!response) {
      if (props.toolCall.status === 'success') return t.value('tool_call_completed')
      return t.value('tool_call_completed')
    }

    if (isSupportTicketCall.value) {
      if (props.toolCall.name === 'ticket_comment') {
        return response.success
          ? t.value('tool_call_ticket_prepared')
          : t.value('tool_call_ticket_update')
      }
      if (response.success) return t.value('tool_call_ticket_completed')
      if (response.ticket?.title) return response.ticket.title
    }

    if (typeof response === 'string') {
      return response.length > 100 ? response.substring(0, 100) + '...' : response
    }

    if (typeof response === 'object') {
      // Show a summary of the object
      if (response.count !== undefined) {
        return t.value('tool_call_found', { count: response.count })
      }
      if (response.message) {
        return response.message
      }
      if (response.success) {
        return t.value('tool_call_success')
      }

      // Filter out _system_note for fields count
      const keys = Object.keys(response).filter((k) => k !== '_system_note')
      return `${keys.length} fields returned`
    }

    return String(response)
  })
</script>

<template>
  <div
    class="my-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/50 overflow-hidden"
  >
    <!-- Tool Call Header -->
    <button
      class="w-full px-4 py-3 flex items-start gap-3 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
      :class="{ 'border-b border-gray-200 dark:border-gray-700': isExpanded && !isLoading }"
      @click="
        () => {
          isExpanded = !isExpanded
        }
      "
    >
      <!-- Icon -->
      <UIcon
        :name="isLoading ? 'i-heroicons-arrow-path' : getToolIcon(toolCall.name)"
        class="w-5 h-5 flex-shrink-0 mt-0.5"
        :class="[
          hasError
            ? 'text-red-500'
            : isCancelled
              ? 'text-amber-500'
              : isLoading
                ? 'text-gray-400 animate-spin'
                : 'text-blue-500'
        ]"
      />

      <!-- Main Content -->
      <div class="flex-1 min-w-0 flex flex-col items-start text-left">
        <div class="flex items-center justify-between w-full gap-2">
          <span
            class="font-medium text-sm truncate"
            :class="
              hasError
                ? 'text-red-600 dark:text-red-400'
                : isCancelled
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-gray-900 dark:text-gray-100'
            "
          >
            {{ formatToolName(toolCall.name) }}
          </span>
          <span class="text-xs text-gray-400 flex-shrink-0">
            {{ formatTime(toolCall.timestamp) }}
          </span>
        </div>

        <span
          v-if="!isExpanded"
          class="text-xs text-gray-500 dark:text-gray-400 w-full truncate text-left mt-0.5"
        >
          {{ responsePreview }}
        </span>
      </div>

      <!-- Chevron -->
      <UIcon
        v-if="!isLoading"
        :name="isExpanded ? 'i-heroicons-chevron-up' : 'i-heroicons-chevron-down'"
        class="w-4 h-4 text-gray-400 flex-shrink-0 mt-1"
      />
    </button>

    <!-- Expanded Details -->
    <div v-if="isExpanded && !isLoading" class="p-4 space-y-4">
      <!-- Arguments -->
      <div v-if="toolCall.args && Object.keys(toolCall.args).length > 0">
        <h4
          class="text-xs font-semibold text-gray-700 dark:text-gray-300 mb-2 flex items-center gap-2"
        >
          <UIcon name="i-heroicons-arrow-right-circle" class="w-4 h-4" />{{ t('tool_call_input') }}
        </h4>
        <div
          class="bg-white dark:bg-gray-950 rounded border border-gray-200 dark:border-gray-800 p-3"
        >
          <ChatTicketPreview
            v-if="isSupportTicketCall"
            :tool-name="toolCall.name"
            :args="toolCall.args"
            compact
            class="mb-3"
          />
          <pre
            v-if="!isSupportTicketCall"
            class="text-xs text-gray-600 dark:text-gray-400 overflow-x-auto"
          ><code>{{ formatJson(toolCall.args) }}</code></pre>
        </div>
      </div>

      <!-- Response -->
      <div v-if="toolCall.response || isCancelled">
        <h4
          class="text-xs font-semibold text-gray-700 dark:text-gray-300 mb-2 flex items-center gap-2"
        >
          <UIcon
            :name="
              hasError
                ? 'i-heroicons-exclamation-circle'
                : isCancelled
                  ? 'i-heroicons-minus-circle'
                  : 'i-heroicons-arrow-left-circle'
            "
            class="w-4 h-4"
            :class="hasError ? 'text-red-500' : isCancelled ? 'text-amber-500' : ''"
          />
          {{
            hasError
              ? t('tool_call_error')
              : isCancelled
                ? t('tool_call_cancelled')
                : t('tool_call_response')
          }}
        </h4>
        <div
          class="rounded border p-3 max-h-96 overflow-y-auto"
          :class="
            hasError
              ? 'bg-red-50 dark:bg-red-950/20 border-red-200 dark:border-red-900'
              : isCancelled
                ? 'bg-amber-50 dark:bg-amber-950/20 border-amber-200 dark:border-amber-900'
                : 'bg-white dark:bg-gray-950 border-gray-200 dark:border-gray-800'
          "
        >
          <ChatTicketPreview
            v-if="isSupportTicketCall && !hasError && !isCancelled"
            :tool-name="toolCall.name"
            :args="toolCall.args"
            :response="toolCall.response"
            class="mb-3"
          />
          <p
            v-if="isSupportTicketCall && (hasError || isCancelled)"
            class="text-xs whitespace-pre-wrap break-words"
            :class="
              hasError ? 'text-red-700 dark:text-red-400' : 'text-amber-700 dark:text-amber-400'
            "
          >
            {{
              toolCall.error ||
              toolCall.response?.error ||
              (isCancelled
                ? t.value('tool_call_cancelled_refine_full')
                : t.value('tool_call_ticket_failed'))
            }}
          </p>
          <pre
            v-if="!isSupportTicketCall"
            class="text-xs overflow-x-auto whitespace-pre-wrap break-words"
            :class="
              hasError
                ? 'text-red-700 dark:text-red-400'
                : isCancelled
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-gray-600 dark:text-gray-400'
            "
          ><code>{{ formatJson(toolCall.response) }}</code></pre>
        </div>
      </div>
    </div>
  </div>
</template>
