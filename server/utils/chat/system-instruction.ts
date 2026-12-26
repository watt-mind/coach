import { userMemoryService } from '../services/userMemoryService'

/** The athlete context of a chat, with the saved memories and the summary of its room. */
export async function composeChatSystemInstruction(params: {
  userId: string
  roomId: string
  roomMetadata?: Record<string, any> | null
  memoryEnabled: boolean
  baseSystemInstruction: string
}) {
  const { globalBlock, roomBlock } = await userMemoryService.composePromptMemoryBlock({
    userId: params.userId,
    roomId: params.roomId,
    memoryEnabled: params.memoryEnabled
  })
  const summary = params.roomMetadata?.historySummary
  const summaryBlock = summary ? `## Previous Conversation Summary\n${summary}` : ''

  return [globalBlock, summaryBlock, roomBlock, params.baseSystemInstruction]
    .filter(Boolean)
    .join('\n\n')
}
