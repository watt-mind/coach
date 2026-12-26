import type { Prisma } from '@prisma/client'
import { getJsonObject, toPrismaInputJsonValue } from '../prisma-json'
import { getToolResultError } from './tool-execution'
import { CHAT_TOOL_EXECUTION_STATUS, isMutatingChatTool } from './turns'

/** A change of an answer that was discarded when the athlete edited their message. */
type KeptChange = {
  toolName: string
  args?: unknown
  result?: unknown
  /** The change started, but its end was never recorded. */
  uncertain?: boolean
}

const MAX_KEPT_CHANGES = 30
const MAX_VALUE_CHARS = 3_000

/**
 * The changes saved by the turns that match, oldest first. Their record is deleted together with the
 * turns, so read it before.
 */
export async function findKeptChanges(
  tx: Prisma.TransactionClient,
  turns: Prisma.ChatTurnWhereInput
): Promise<KeptChange[]> {
  const executions = await tx.chatTurnToolExecution.findMany({
    where: {
      turn: turns,
      status: { in: [CHAT_TOOL_EXECUTION_STATUS.STARTED, CHAT_TOOL_EXECUTION_STATUS.COMPLETED] }
    },
    orderBy: { createdAt: 'asc' },
    select: { toolName: true, status: true, result: true, metadata: true }
  })

  return executions.flatMap(({ toolName, status, result, metadata }) => {
    const details = getJsonObject(metadata) || {}
    if (
      !isMutatingChatTool(toolName) ||
      toolName.startsWith('sync_') ||
      details.cachedResult ||
      getToolResultError(result)
    ) {
      return []
    }
    return [
      {
        toolName,
        args: details.args,
        ...(status === CHAT_TOOL_EXECUTION_STATUS.STARTED ? { uncertain: true } : { result })
      }
    ]
  })
}

/** Adds the changes to the metadata of the edited message, after those of an earlier edit. */
export function keepChanges(messageMetadata: Record<string, any>, changes: KeptChange[]) {
  if (changes.length === 0) return messageMetadata
  const earlier = Array.isArray(messageMetadata.keptChanges) ? messageMetadata.keptChanges : []
  return {
    ...messageMetadata,
    keptChanges: toPrismaInputJsonValue([...earlier, ...changes].slice(-MAX_KEPT_CHANGES))
  }
}

const describe = (value: unknown) => {
  const text = JSON.stringify(value ?? null)
  return text.length > MAX_VALUE_CHARS ? `${text.slice(0, MAX_VALUE_CHARS)}…` : text
}

/** Tells the model what is saved already, or null when the message has no such changes. */
export function buildKeptChangesNote(messageMetadata: unknown) {
  const changes = getJsonObject(messageMetadata as Prisma.JsonValue)?.keptChanges
  if (!Array.isArray(changes) || changes.length === 0) return null

  const lines = (changes as KeptChange[]).map(
    ({ toolName, args, result, uncertain }, index) =>
      `${index + 1}. ${toolName} with ${describe(args)}: ${
        uncertain ? 'may have been saved, check it first' : `saved, result ${describe(result)}`
      }`
  )
  return `[Note from the app, not written by the user: the user edited this message. The answer to its earlier version is gone, but the changes it made are still saved, in this order (a later one can have replaced or removed an earlier one):
${lines.join('\n')}
Do not save the same thing again. When the edited message corrects one of these changes, update or remove the saved entry by its id; read the current data first if you don't have the id. When it is unclear whether the user wants an additional entry, ask before you add one.]`
}
