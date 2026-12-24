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
      get_recent_workouts: 'i-lucide-chart-column',
      get_workout_details: 'i-lucide-file-search',
      get_nutrition_log: 'i-lucide-cake',
      get_wellness_metrics: 'i-lucide-heart',
      search_workouts: 'i-lucide-search',
      get_performance_metrics: 'i-lucide-chart-pie',
      get_planned_workouts: 'i-lucide-calendar-days',
      create_planned_workout: 'i-lucide-circle-plus',
      update_planned_workout: 'i-lucide-square-pen',
      reschedule_planned_workout: 'i-lucide-calendar-days',
      delete_planned_workout: 'i-lucide-trash-2',
      get_training_availability: 'i-lucide-clock',
      update_training_availability: 'i-lucide-calendar',
      generate_training_plan: 'i-lucide-sparkles',
      get_current_plan: 'i-lucide-file-text',
      get_workout_stream: 'i-lucide-chart-column',
      create_chart: 'i-lucide-chart-line',
      forecast_training_load: 'i-lucide-chart-column',
      ticket_create: 'i-lucide-ticket',
      report_bug: 'i-lucide-bug',
      ticket_update: 'i-lucide-square-pen',
      ticket_comment: 'i-lucide-messages-square',
      ticket_get: 'i-lucide-clipboard-list'
    }
    return iconMap[name] || 'i-lucide-wrench'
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
  <div class="my-3 rounded-lg border border-default bg-muted/50 overflow-hidden">
    <!-- Tool Call Header -->
    <button
      class="w-full px-4 py-3 flex items-start gap-3 hover:bg-elevated transition-colors"
      :class="{ 'border-b border-default': isExpanded && !isLoading }"
      @click="
        () => {
          isExpanded = !isExpanded
        }
      "
    >
      <!-- Icon -->
      <UIcon
        :name="isLoading ? 'i-lucide-refresh-cw' : getToolIcon(toolCall.name)"
        class="w-5 h-5 flex-shrink-0 mt-0.5"
        :class="[
          hasError
            ? 'text-red-500'
            : isCancelled
              ? 'text-amber-500'
              : isLoading
                ? 'text-dimmed animate-spin'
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
                  : 'text-highlighted'
            "
          >
            {{ formatToolName(toolCall.name) }}
          </span>
          <span class="text-xs text-muted flex-shrink-0">
            {{ formatTime(toolCall.timestamp) }}
          </span>
        </div>

        <span v-if="!isExpanded" class="text-xs text-muted w-full truncate text-left mt-0.5">
          {{ responsePreview }}
        </span>
      </div>

      <!-- Chevron -->
      <UIcon
        v-if="!isLoading"
        :name="isExpanded ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
        class="w-4 h-4 text-dimmed flex-shrink-0 mt-1"
      />
    </button>

    <!-- Expanded Details -->
    <div v-if="isExpanded && !isLoading" class="p-4 space-y-4">
      <!-- Arguments -->
      <div v-if="toolCall.args && Object.keys(toolCall.args).length > 0">
        <h4 class="text-sm font-semibold text-highlighted mb-2 flex items-center gap-2">
          <UIcon name="i-lucide-circle-arrow-right" class="w-4 h-4" />{{ t('tool_call_input') }}
        </h4>
        <div class="bg-default rounded border border-default p-3">
          <ChatTicketPreview
            v-if="isSupportTicketCall"
            :tool-name="toolCall.name"
            :args="toolCall.args"
            compact
            class="mb-3"
          />
          <pre
            v-if="!isSupportTicketCall"
            class="text-xs text-toned overflow-x-auto"
          ><code>{{ formatJson(toolCall.args) }}</code></pre>
        </div>
      </div>

      <!-- Response -->
      <div v-if="toolCall.response || isCancelled">
        <h4 class="text-sm font-semibold text-highlighted mb-2 flex items-center gap-2">
          <UIcon
            :name="
              hasError
                ? 'i-lucide-circle-alert'
                : isCancelled
                  ? 'i-lucide-circle-minus'
                  : 'i-lucide-circle-arrow-left'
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
                : 'bg-default border-default'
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
              (isCancelled ? t('tool_call_cancelled_refine_full') : t('tool_call_ticket_failed'))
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
                  : 'text-toned'
            "
          ><code>{{ formatJson(toolCall.response) }}</code></pre>
        </div>
      </div>
    </div>
  </div>
</template>
