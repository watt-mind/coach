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

  // Format tool name for display
  const formatToolName = (name: string) => {
    return name
      .split('_')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ')
  }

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
  <div
    class="my-3 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 overflow-hidden"
  >
    <div class="px-4 py-3 flex items-start gap-3">
      <UIcon
        name="i-heroicons-shield-check"
        class="w-5 h-5 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5"
      />
      <div class="flex-1 min-w-0">
        <h4 class="font-medium text-sm text-amber-900 dark:text-amber-100 mb-1">
          {{ t('approval_title') }}
        </h4>
        <p class="text-xs text-amber-700 dark:text-amber-300 mb-3">
          {{ questionParts[0] }}<strong>{{ formatToolName(toolCall.toolName) }}</strong
          >{{ questionParts[1] }}
        </p>

        <!-- Arguments Preview -->
        <div
          v-if="toolCall.args && Object.keys(toolCall.args).length > 0"
          class="bg-white dark:bg-black/20 rounded border border-amber-200 dark:border-amber-800/50 p-2 mb-3"
        >
          <ChatTicketPreview
            v-if="isSupportTicketTool"
            :tool-name="toolCall.toolName"
            :args="toolCall.args"
            compact
            class="mb-2"
          />
          <pre
            v-if="!isSupportTicketTool"
            class="text-[10px] text-gray-600 dark:text-gray-400 overflow-x-auto"
          ><code>{{ formatJson(toolCall.args) }}</code></pre>
        </div>

        <!-- Result State -->
        <div v-if="resultText" class="flex items-center gap-2">
          <UIcon
            :name="isApprovedResult ? 'i-heroicons-check-circle' : 'i-heroicons-minus-circle'"
            :class="isApprovedResult ? 'text-green-500' : 'text-amber-500'"
            class="w-5 h-5"
          />
          <span class="text-xs font-medium text-gray-700 dark:text-gray-300">
            {{ isApprovedResult ? t('approval_approved') : resultText }}
          </span>
        </div>

        <!-- Action Buttons -->
        <div v-else-if="showDenyEditor" class="space-y-2">
          <UTextarea
            v-model="denyReason"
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
              icon="i-heroicons-paper-airplane"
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
            icon="i-heroicons-check"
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
            icon="i-heroicons-x-mark"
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
