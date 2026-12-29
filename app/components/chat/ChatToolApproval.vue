<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import ChatTicketPreview from '~/components/chat/ChatTicketPreview.vue'

  interface Props {
    approvalId: string
    toolCall: {
      toolName: string
      args: any
    }
    result?: unknown
    /** Why the approved action was refused. It can be approved again. */
    failure?: string | null
  }

  const { t } = useTranslate('chat')
  const props = defineProps<Props>()
  const emit = defineEmits(['approve', 'deny'])

  const submitToolApproval = inject<
    ((approval: { approvalId: string; approved: boolean; result?: string }) => Promise<void>) | null
  >('chatToolApproval', null)

  const submitting = ref(false)
  const showDenyEditor = ref(false)
  const denyReason = ref('')
  const supportToolNames = new Set([
    'ticket_create',
    'report_bug',
    'ticket_update',
    'ticket_comment'
  ])
  const isSupportTicketTool = computed(() => supportToolNames.has(props.toolCall.toolName))
  const resultText = computed(() => {
    if (typeof props.result === 'string') return props.result
    if (props.result == null) return ''
    if (typeof props.result === 'object') {
      try {
        return JSON.stringify(props.result)
      } catch {
        return String(props.result)
      }
    }
    return String(props.result)
  })
  const resultLabel = computed(() => resultText.value.toLowerCase())
  const isApprovedResult = computed(
    () =>
      resultLabel.value.includes('confirmed') ||
      resultLabel.value.includes('approved') ||
      resultLabel.value === 'approved'
  )

  const { formatToolName } = useToolName()
  const { formatLocalizedDate } = useLocalizedDate()

  /** What approving the generation of a week does to the calendar. */
  const weekNote = computed(() => {
    if (props.toolCall.toolName !== 'generate_training_week') return ''
    const [start, end] = [props.toolCall.args?.start_date, props.toolCall.args?.end_date].map(
      (value) => {
        const day = new Date(String(value))
        return Number.isNaN(day.getTime())
          ? String(value ?? '')
          : formatLocalizedDate(day, {
              weekday: 'short',
              month: 'short',
              day: 'numeric',
              timeZone: 'UTC'
            })
      }
    )
    return t.value('approval_week_note', { start, end })
  })

  // Split around the tool name so it can stay bold in any word order
  const questionParts = computed(() =>
    t.value('approval_question', { tool: '\u0000' }).split('\u0000')
  )

  // Format JSON for display
  const formatJson = (obj: any) => {
    return JSON.stringify(obj, null, 2)
  }

  // Reset submitting if the parent provides a result (approval was processed)
  watch(
    () => resultText.value,
    (val) => {
      if (val) submitting.value = false
    }
  )

  watch(
    () => props.failure,
    (failure) => {
      if (failure != null) submitting.value = false
    }
  )

  const submitApproval = async (payload: {
    approvalId: string
    approved: boolean
    result: string
  }) => {
    if (submitToolApproval) {
      await submitToolApproval(payload)
      return
    }

    emit(payload.approved ? 'approve' : 'deny', {
      approvalId: payload.approvalId,
      result: payload.result
    })
  }

  const handleApprove = async () => {
    if (submitting.value || resultText.value) return
    submitting.value = true
    try {
      await submitApproval({
        approvalId: props.approvalId,
        approved: true,
        result: 'User confirmed action.'
      })
    } catch {
      submitting.value = false
    }
  }

  const openDenyEditor = () => {
    showDenyEditor.value = true
  }

  const closeDenyEditor = () => {
    showDenyEditor.value = false
    denyReason.value = ''
  }

  const handleDeny = async () => {
    if (submitting.value || resultText.value) return
    submitting.value = true
    const trimmedReason = denyReason.value.trim()
    const result = isSupportTicketTool.value
      ? trimmedReason
        ? `User cancelled this ticket draft for refinement. Requested changes: ${trimmedReason}`
        : 'User cancelled this ticket draft for now. Ask what should be changed, or confirm if they want to cancel.'
      : trimmedReason
        ? `User cancelled action. Reason: ${trimmedReason}`
        : 'User cancelled action.'

    try {
      await submitApproval({
        approvalId: props.approvalId,
        approved: false,
        result
      })
    } catch {
      submitting.value = false
    }
  }

  const handleDenyClick = () => {
    if (isSupportTicketTool.value) {
      openDenyEditor()
      return
    }
    handleDeny()
  }
</script>

<template>
  <div class="my-3 rounded-lg border border-warning/25 bg-warning/10 overflow-hidden">
    <div class="px-4 py-3 flex items-start gap-3">
      <UIcon name="i-ph-shield-check-bold" class="w-5 h-5 text-muted flex-shrink-0 mt-0.5" />
      <div class="flex-1 min-w-0">
        <h4 class="text-sm font-semibold text-warning mb-1">
          {{ t('approval_title') }}
        </h4>
        <p class="text-xs text-warning mb-3">
          {{ questionParts[0] }}<strong>{{ formatToolName(toolCall.toolName) }}</strong
          >{{ questionParts[1] }}
        </p>

        <p v-if="weekNote" class="mb-3 text-xs text-default">{{ weekNote }}</p>

        <!-- Arguments Preview -->
        <div v-if="toolCall.args && Object.keys(toolCall.args).length > 0" class="mb-3">
          <ChatTicketPreview
            v-if="isSupportTicketTool"
            :tool-name="toolCall.toolName"
            :args="toolCall.args"
            compact
            class="mb-2"
          />
          <pre
            v-if="!isSupportTicketTool"
            class="text-2xs text-toned overflow-x-auto"
          ><code>{{ formatJson(toolCall.args) }}</code></pre>
        </div>

        <p v-if="!resultText && failure != null" class="mb-3 text-xs text-error">
          {{ t('approval_failed', { reason: failure }) }}
        </p>

        <!-- Result State -->
        <div v-if="resultText" class="flex items-center gap-2">
          <UIcon
            :name="isApprovedResult ? 'i-ph-check-circle-bold' : 'i-ph-minus-circle-bold'"
            :class="isApprovedResult ? 'text-success' : 'text-warning'"
            class="w-5 h-5"
          />
          <span class="text-xs font-medium text-default">
            {{ isApprovedResult ? t('approval_approved') : resultText }}
          </span>
        </div>

        <!-- Action Buttons -->
        <div v-else-if="showDenyEditor" class="space-y-2">
          <UTextarea
            v-model="denyReason"
            :aria-label="
              isSupportTicketTool
                ? t('approval_ticket_placeholder')
                : t('approval_reason_placeholder')
            "
            size="xs"
            :rows="3"
            :placeholder="
              isSupportTicketTool
                ? t('approval_ticket_placeholder')
                : t('approval_reason_placeholder')
            "
            class="w-full"
          />
          <div class="flex gap-2">
            <UButton
              size="xs"
              color="neutral"
              variant="solid"
              icon="i-ph-paper-plane-tilt-bold"
              :loading="submitting"
              @click="
                () => {
                  void handleDeny()
                }
              "
            >
              {{ t('approval_cancel_action') }}
            </UButton>
            <UButton
              size="xs"
              color="neutral"
              variant="ghost"
              :disabled="submitting"
              @click="
                () => {
                  void closeDenyEditor()
                }
              "
            >
              {{ t('approval_back') }}
            </UButton>
          </div>
        </div>

        <div v-else class="flex gap-2">
          <UButton
            size="xs"
            color="primary"
            variant="solid"
            icon="i-ph-check-bold"
            :loading="submitting"
            :disabled="submitting || Boolean(resultText)"
            @click="
              () => {
                void handleApprove()
              }
            "
          >
            {{ t('approval_approve') }}
          </UButton>
          <UButton
            size="xs"
            color="neutral"
            variant="ghost"
            icon="i-ph-x-bold"
            :loading="submitting"
            @click="
              () => {
                void handleDenyClick()
              }
            "
          >
            {{ t('action_cancel') }}
          </UButton>
        </div>
      </div>
    </div>
  </div>
</template>
