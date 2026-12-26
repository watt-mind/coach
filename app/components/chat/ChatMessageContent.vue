<script setup lang="ts">
  import { computed, defineAsyncComponent } from 'vue'
  import { useTranslate } from '@tolgee/vue'
  import ChatMdcContent from '~/components/chat/ChatMdcContent.vue'
  import ChatToolCall from '~/components/ChatToolCall.vue'
  import ChatToolApproval from '~/components/chat/ChatToolApproval.vue'
  import ChatDomainToolCard from '~/components/chat/ChatDomainToolCard.vue'
  import ChatPlannedWorkoutCard from '~/components/chat/ChatPlannedWorkoutCard.vue'
  import ChatTicketToolCard from '~/components/chat/ChatTicketToolCard.vue'
  import { splitTextLinks } from '~/utils/text-links'
  import { hasRenderableStructure } from '~/utils/workout-structure'

  const ChatChart = defineAsyncComponent(() => import('~/components/ChatChart.vue'))

  const { t } = useTranslate('chat')
  const props = withDefaults(
    defineProps<{
      message: any
      allMessages?: any[]
      showTools?: boolean
      showCharts?: boolean
      showApprovals?: boolean
    }>(),
    {
      allMessages: () => [],
      showTools: true,
      showCharts: true,
      showApprovals: true
    }
  )

  const emit = defineEmits(['tool-approval', 'image-error'])

  // Ensure parts always exists for unified rendering
  const normalizedParts = computed(() => {
    const parts =
      props.message.parts && props.message.parts.length
        ? props.message.parts
        : props.message.content
          ? [{ type: 'text', text: props.message.content }]
          : []

    return parts.filter(
      (part: any) => part?.type !== 'text' || (typeof part.text === 'string' && part.text.trim())
    )
  })

  // Check if an approval request has been answered in subsequent messages
  const getApprovalResult = (approvalId: string) => {
    if (!props.allMessages) return null
    for (const msg of props.allMessages) {
      if (msg.role === 'tool') {
        const parts = msg.parts || (Array.isArray(msg.content) ? msg.content : [])
        const part = parts.find(
          (p: any) =>
            (p.type === 'tool-result' || p.type === 'tool-approval-response') &&
            (p.toolCallId === approvalId || p.approvalId === approvalId)
        )
        if (part) {
          return part.result || (part.approved ? 'Approved' : t.value('approval_denied'))
        }
      }
    }
    return null
  }

  // A later user message cancels a pending draft, as in server/utils/chat/approval-continuation.ts.
  // One sent while the draft was still being generated does not.
  const isDraftCancelled = computed(() => {
    const index = props.allMessages.findIndex((msg) => msg.id === props.message.id)
    if (index === -1) return false
    const finishedAt = props.message.metadata?.turnFinishedAt
    return props.allMessages
      .slice(index + 1)
      .some(
        (msg) =>
          msg.role === 'user' &&
          !msg.metadata?.localOnly &&
          (!finishedAt || new Date(msg.createdAt) > new Date(finishedAt))
      )
  })

  const getApprovalCardResult = (approvalId: string) =>
    getApprovalResult(approvalId) ??
    (isDraftCancelled.value ? t.value('message_cancelled_later') : null)

  // Extract charts from both metadata (persisted) and tool parts (immediate)
  const charts = computed(() => {
    if (!props.showCharts) return []
    const list = []

    // 1. From Metadata (Persisted)
    if (props.message.metadata?.charts?.length) {
      list.push(...props.message.metadata.charts)
    }

    // 2. From Tool Invocations (Immediate)
    if (props.message.parts && props.message.parts.length) {
      props.message.parts.forEach((part: any) => {
        if (
          (part.type === 'tool-invocation' || part.type.startsWith('tool-')) &&
          (part.toolName === 'create_chart' ||
            (part.type.startsWith('tool-') && part.type.includes('create_chart')))
        ) {
          const result = part.result || part.output
          if (!props.message.metadata?.charts?.length && result && result.success) {
            list.push({
              id: `temp-${part.toolCallId}`,
              ...result
            })
          }
        }
      })
    }

    return list
  })

  const getPartToolName = (part: any) =>
    (part as any).toolName || (part.type?.startsWith('tool-') ? part.type.replace('tool-', '') : '')

  const getPartToolArgs = (part: any) => (part as any).args || (part as any).input

  const getPartToolResponse = (part: any) => (part as any).result || (part as any).output

  const plannedWorkoutToolNames = new Set([
    'create_planned_workout',
    'update_planned_workout',
    'reschedule_planned_workout',
    'adjust_planned_workout',
    'generate_planned_workout_structure',
    'publish_planned_workout',
    'get_planned_workout_details',
    'get_planned_workout_structure',
    'set_planned_workout_structure',
    'patch_planned_workout_structure'
  ])

  const supportTicketToolNames = new Set([
    'ticket_create',
    'report_bug',
    'find_bug_reports',
    'ticket_get',
    'ticket_search',
    'ticket_update',
    'ticket_comment'
  ])

  const hasPlannedWorkoutStructure = (response: any) => {
    if (!response || typeof response !== 'object') return false
    const structure = response.structuredWorkout || response.structured_workout
    return hasRenderableStructure(structure)
  }

  const shouldRenderPlannedWorkoutCard = (part: any) => {
    if (!(part.type === 'tool-invocation' || part.type?.startsWith('tool-'))) return false
    const toolName = getPartToolName(part)
    if (!plannedWorkoutToolNames.has(toolName)) return false
    const args = getPartToolArgs(part)
    const response = getPartToolResponse(part)
    if (hasPlannedWorkoutStructure(response)) return true
    if (toolName === 'create_planned_workout' && args?.date) return true
    return Boolean(response?.workout_id || args?.workout_id)
  }

  const shouldRenderSupportTicketCard = (part: any) => {
    if (!(part.type === 'tool-invocation' || part.type?.startsWith('tool-'))) return false
    const toolName = getPartToolName(part)
    return supportTicketToolNames.has(toolName)
  }

  const shouldRenderToolCall = (part: any) => {
    if (!props.showTools) return false
    if (!(part.type === 'tool-invocation' || part.type?.startsWith('tool-'))) return false
    if (part.type === 'tool-approval-response') return false

    // Already handled by PlannedWorkoutCard
    if (shouldRenderPlannedWorkoutCard(part)) return false
    if (shouldRenderSupportTicketCard(part)) return false

    // Hide successful chart tool calls if charts are being shown visually
    const toolName = getPartToolName(part)
    if (toolName === 'create_chart' && props.showCharts) {
      const response = getPartToolResponse(part)
      if (response && response.success) return false
    }

    if (shouldRenderDomainToolCard(part)) return false

    return true
  }

  const shouldRenderDomainToolCard = (part: any) => {
    if (!props.showTools) return false
    if (!(part.type === 'tool-invocation' || part.type?.startsWith('tool-'))) return false
    if (part.type === 'tool-approval-response') return false
    if (shouldRenderPlannedWorkoutCard(part)) return false
    if (shouldRenderSupportTicketCard(part)) return false

    const toolName = getPartToolName(part)
    if (toolName === 'create_chart' && props.showCharts) {
      const response = getPartToolResponse(part)
      if (response && response.success) return false
    }

    return true
  }

  const isUserMessage = computed(() => props.message?.role === 'user')

  const toMdcSafeText = (value: unknown) => {
    if (typeof value !== 'string') return ''
    // Escape Vue-style double curly braces to prevent MDC from trying to evaluate them
    let sanitized = value.replaceAll('{{', '&#123;&#123;').replaceAll('}}', '&#125;&#125;')
    // Ensure code blocks are properly closed to avoid MDC parsing errors (basic check)
    const codeBlockCount = (sanitized.match(/```/g) || []).length
    if (codeBlockCount % 2 !== 0) {
      sanitized += '\n```'
    }
    return sanitized
  }

  const isImageFile = (part: any) =>
    part?.type === 'file' &&
    typeof part.mediaType === 'string' &&
    part.mediaType.startsWith('image/')

  const isAudioFile = (part: any) =>
    part?.type === 'file' &&
    typeof part.mediaType === 'string' &&
    part.mediaType.startsWith('audio/')

  const isVideoFile = (part: any) =>
    part?.type === 'file' &&
    typeof part.mediaType === 'string' &&
    part.mediaType.startsWith('video/')
</script>

<template>
  <div class="space-y-4">
    <!-- Message Parts -->
    <div
      v-for="(part, index) in normalizedParts"
      :key="`${message.id}-part-${index}`"
      class="message-part"
    >
      <!-- Text Part -->
      <div
        v-if="part.type === 'text' && part.text && part.text.trim()"
        class="relative group/message max-w-none"
      >
        <!-- What a person wrote is shown as typed: no markdown, no HTML -->
        <div
          v-if="isUserMessage"
          class="whitespace-pre-wrap [overflow-wrap:anywhere] leading-7 text-pretty"
        >
          <template
            v-for="(piece, pieceIndex) in splitTextLinks(part.text.trim())"
            :key="pieceIndex"
            ><a
              v-if="piece.href"
              :href="piece.href"
              target="_blank"
              rel="noopener noreferrer nofollow"
              class="underline underline-offset-2"
              >{{ piece.text }}</a
            ><template v-else>{{ piece.text }}</template></template
          >
        </div>
        <div
          v-else
          class="max-w-none [&_p]:my-1 [&_p]:leading-7 [&_p]:text-pretty [&_strong]:font-semibold [&_strong]:text-highlighted [&_table]:bg-default [&_table]:tabular-nums [&_th]:bg-muted [&_th]:text-highlighted"
        >
          <ChatMdcContent :value="toMdcSafeText(part.text)" />
        </div>
        <div v-if="isUserMessage && message.metadata?.editedAt" class="mt-2 text-2xs text-muted">
          {{ t('message_edited') }}
        </div>
      </div>

      <div v-else-if="part.type === 'file'" class="space-y-2">
        <a
          v-if="isImageFile(part)"
          :href="part.url"
          target="_blank"
          rel="noopener noreferrer"
          class="block overflow-hidden rounded-xl border border-default bg-default transition hover:opacity-95"
        >
          <img
            :src="part.url"
            :alt="part.filename || t('message_uploaded_image')"
            class="max-h-80 w-full object-cover"
            @error="emit('image-error', part.url)"
          />
        </a>

        <div v-else-if="isAudioFile(part)" class="rounded-xl border border-default bg-default p-3">
          <audio controls preload="metadata" class="w-full">
            <source :src="part.url" :type="part.mediaType" />
          </audio>
        </div>

        <div
          v-else-if="isVideoFile(part)"
          class="overflow-hidden rounded-xl border border-default bg-default"
        >
          <video controls preload="metadata" class="aspect-video w-full bg-black object-cover">
            <source :src="part.url" :type="part.mediaType" />
          </video>
        </div>

        <a
          :href="part.url"
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex items-center gap-2 text-sm text-primary hover:underline"
        >
          <UIcon
            :name="
              isImageFile(part)
                ? 'i-ph-image-bold'
                : isVideoFile(part)
                  ? 'i-ph-film-strip-bold'
                  : 'i-ph-paperclip-bold'
            "
            class="h-4 w-4"
          />
          <span>{{ part.filename || t('message_open_attachment') }}</span>
        </a>
      </div>

      <!-- Tool Approval Request -->
      <ChatToolApproval
        v-else-if="
          showApprovals &&
          (part.type === 'tool-approval-request' ||
            (part.type.startsWith('tool-') && (part as any).state === 'approval-requested'))
        "
        :approval-id="
          (part as any).approvalId || (part as any).approval?.id || (part as any).toolCallId
        "
        :tool-call="{
          toolName:
            (part as any).toolCall?.toolName ||
            (part as any).toolName ||
            part.type.replace('tool-', ''),
          args: (part as any).toolCall?.args || (part as any).args || (part as any).input
        }"
        :result="
          getApprovalCardResult(
            (part as any).approvalId || (part as any).approval?.id || (part as any).toolCallId
          )
        "
        @approve="(e) => emit('tool-approval', { ...e, approved: true })"
        @deny="(e) => emit('tool-approval', { ...e, approved: false })"
      />

      <!-- Tool Invocation Part -->
      <ChatPlannedWorkoutCard
        v-else-if="showTools && shouldRenderPlannedWorkoutCard(part)"
        :tool-name="getPartToolName(part)"
        :response="getPartToolResponse(part)"
        :args="getPartToolArgs(part)"
      />

      <!-- Tool Invocation Part -->
      <ChatTicketToolCard
        v-else-if="showTools && shouldRenderSupportTicketCard(part)"
        :tool-name="getPartToolName(part)"
        :response="getPartToolResponse(part)"
        :args="getPartToolArgs(part)"
        :status="
          (part as any).state === 'result' || (part as any).state === 'output-available'
            ? 'success'
            : (part as any).state === 'error' ||
                (part as any).state === 'output-error' ||
                (part as any).state === 'output-denied'
              ? 'error'
              : 'loading'
        "
      />

      <!-- Tool Invocation Part -->
      <ChatDomainToolCard
        v-else-if="showTools && shouldRenderDomainToolCard(part)"
        :tool-name="getPartToolName(part)"
        :response="getPartToolResponse(part)"
        :args="getPartToolArgs(part)"
        :status="
          (part as any).state === 'result' || (part as any).state === 'output-available'
            ? 'success'
            : (part as any).state === 'error' ||
                (part as any).state === 'output-error' ||
                (part as any).state === 'output-denied'
              ? 'error'
              : 'loading'
        "
      />

      <!-- Tool Invocation Part -->
      <ChatToolCall
        v-else-if="shouldRenderToolCall(part)"
        :tool-call="{
          name: getPartToolName(part),
          args: getPartToolArgs(part),
          response: getPartToolResponse(part),
          error: (part as any).errorText || (part as any).error,
          timestamp:
            (message as any).createdAt && !isNaN(new Date((message as any).createdAt).getTime())
              ? new Date((message as any).createdAt).toISOString()
              : new Date().toISOString(),
          status:
            (part as any).state === 'result' || (part as any).state === 'output-available'
              ? 'success'
              : (part as any).state === 'error' ||
                  (part as any).state === 'output-error' ||
                  (part as any).state === 'output-denied'
                ? 'error'
                : 'loading'
        }"
      />

      <!-- Hidden Parts (Internal) -->
      <div v-else-if="part.type === 'tool-approval-response'" class="hidden"></div>

      <!-- Fallback Debug (ignore step-start) -->
      <div
        v-else-if="part.type !== 'step-start'"
        class="text-2xs text-error border border-error/25 p-1 my-1 rounded bg-error/10 font-mono overflow-auto max-h-40"
      >
        <div>Unknown part type: {{ part.type }}</div>
        <pre>{{ JSON.stringify(part, null, 2) }}</pre>
      </div>
    </div>

    <!-- Charts -->
    <div v-if="showCharts && charts.length" class="mt-4 space-y-4">
      <ChatChart v-for="chart in charts" :key="chart.id" :chart-data="chart" />
    </div>
  </div>
</template>
