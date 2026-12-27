import type { Prisma } from '@prisma/client'
import { getJsonObject } from '../prisma-json'

type LaterMessage = {
  id: string
  senderId: string
  metadata: Prisma.JsonValue | null
  turn: { userMessageId: string } | null
}

const idsIn = (metadata: Prisma.JsonValue | null, keys: string[]) => {
  const values = getJsonObject(metadata) || {}
  return keys
    .flatMap((key) => (Array.isArray(values[key]) ? (values[key] as any[]) : []))
    .flatMap((entry) => [entry?.toolCallId, entry?.approvalId])
    .filter((id): id is string => typeof id === 'string')
}

const isApprovalAnswer = (metadata: Prisma.JsonValue | null) => {
  const parts = getJsonObject(metadata)?.toolResponse
  return Array.isArray(parts) && parts.some((part: any) => part?.type === 'tool-approval-response')
}

/**
 * Which messages after an edited one stay. The answer to an earlier question can be saved later
 * than the edited message, when that one was sent while the answer was still being written. The
 * approvals and denials of actions which that answer prepared stay with it.
 *
 * `laterMessages` are all messages after the edited one, oldest first.
 */
export function findKeptMessages(editedMessageId: string, laterMessages: LaterMessage[]) {
  const laterIds = new Set(laterMessages.map(({ id }) => id))
  const keptIds = new Set<string>()
  const isKept = (id: string) => id !== editedMessageId && (!laterIds.has(id) || keptIds.has(id))

  for (const { id, senderId, metadata, turn } of laterMessages) {
    if (turn && turn.userMessageId !== id) {
      if (isKept(turn.userMessageId)) keptIds.add(id)
    } else if (senderId === 'system_tool') {
      const answered = idsIn(metadata, ['toolResponse'])
      // Rooms from before turns have results of ordinary tool calls that belong to no turn.
      if (!turn && !isApprovalAnswer(metadata)) continue
      const draft = laterMessages.find(
        (message) =>
          message.senderId === 'ai_agent' &&
          idsIn(message.metadata, ['pendingApprovals', 'toolApprovals']).some((approvalId) =>
            answered.includes(approvalId)
          )
      )
      // Without a draft among these messages, it was written before the edited message.
      if (answered.length > 0 && (!draft || keptIds.has(draft.id))) keptIds.add(id)
    }
  }

  return { keptIds, isKept }
}
