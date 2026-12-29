<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { cutAtCharacters } from '#shared/truncate-text'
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
      get_recent_workouts: 'i-ph-chart-bar-bold',
      get_workout_details: 'i-ph-file-magnifying-glass-bold',
      get_nutrition_log: 'i-ph-fork-knife-bold',
      get_wellness_metrics: 'i-ph-heart-bold',
      search_workouts: 'i-ph-magnifying-glass-bold',
      get_performance_metrics: 'i-ph-chart-pie-slice-bold',
      get_planned_workouts: 'i-ph-calendar-dots-bold',
      create_planned_workout: 'i-ph-plus-circle-bold',
      update_planned_workout: 'i-ph-note-pencil-bold',
      reschedule_planned_workout: 'i-ph-calendar-dots-bold',
      swap_planned_workouts: 'i-ph-calendar-dots-bold',
      skip_planned_workout: 'i-ph-calendar-dots-bold',
      delete_planned_workout: 'i-ph-trash-bold',
      get_training_availability: 'i-ph-clock-bold',
      update_training_availability: 'i-ph-calendar-blank-bold',
      generate_training_plan: 'i-ph-sparkle-bold',
      generate_training_week: 'i-ph-sparkle-bold',
      get_current_plan: 'i-ph-file-text-bold',
      get_workout_stream: 'i-ph-chart-bar-bold',
      create_chart: 'i-ph-chart-line-up-bold',
      forecast_training_load: 'i-ph-chart-bar-bold',
      ticket_create: 'i-ph-ticket-bold',
      report_bug: 'i-ph-bug-bold',
      ticket_update: 'i-ph-note-pencil-bold',
      ticket_comment: 'i-ph-chat-circle-dots-bold',
      ticket_get: 'i-ph-clipboard-text-bold'
    }
    return iconMap[name] || 'i-ph-wrench-bold'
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
      return response.length > 100 ? cutAtCharacters(response, 100) + '...' : response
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
  <div class="my-3 rounded-lg border border-default bg-muted overflow-hidden">
    <!-- Tool Call Header -->
    <button
      :aria-expanded="isExpanded"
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
        :name="isLoading ? 'i-ph-circle-notch-bold' : getToolIcon(toolCall.name)"
        class="w-5 h-5 flex-shrink-0 mt-0.5"
        :class="[
          hasError
            ? 'text-error'
            : isCancelled
              ? 'text-warning'
              : isLoading
                ? 'text-dimmed animate-spin'
                : 'text-info'
        ]"
      />

      <!-- Main Content -->
      <div class="flex-1 min-w-0 flex flex-col items-start text-left">
        <div class="flex items-center justify-between w-full gap-2">
          <span
            class="font-medium text-sm truncate"
            :class="hasError ? 'text-error' : isCancelled ? 'text-warning' : 'text-highlighted'"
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
        :name="isExpanded ? 'i-ph-caret-up-bold' : 'i-ph-caret-down-bold'"
        class="w-4 h-4 text-dimmed flex-shrink-0 mt-1"
      />
    </button>

    <!-- Expanded Details -->
    <div v-if="isExpanded && !isLoading" class="p-4 space-y-4">
      <!-- Arguments -->
      <div v-if="toolCall.args && Object.keys(toolCall.args).length > 0">
        <h4 class="text-sm font-semibold text-highlighted mb-2 flex items-center gap-2">
          <UIcon name="i-ph-arrow-circle-right-bold" class="w-4 h-4" />{{ t('tool_call_input') }}
        </h4>
        <div>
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
                ? 'i-ph-warning-circle-bold'
                : isCancelled
                  ? 'i-ph-minus-circle-bold'
                  : 'i-ph-arrow-circle-left-bold'
            "
            class="w-4 h-4"
            :class="hasError ? 'text-error' : isCancelled ? 'text-warning' : ''"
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
              ? 'bg-error/10 border-error/25'
              : isCancelled
                ? 'bg-warning/10 border-warning/25'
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
            :class="hasError ? 'text-error' : 'text-warning'"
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
            :class="hasError ? 'text-error' : isCancelled ? 'text-warning' : 'text-toned'"
          ><code>{{ formatJson(toolCall.response) }}</code></pre>
        </div>
      </div>
    </div>
  </div>
</template>
