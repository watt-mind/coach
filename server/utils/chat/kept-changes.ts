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
      // A chart is part of the answer that was discarded, so it has to be drawn again.
      toolName === 'create_chart' ||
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

/** Tools that add one more entry with every call. */
const ADDING_TOOLS = new Set([
  'log_nutrition_meal',
  'log_hydration_intake',
  'create_planned_workout',
  'create_manual_workout',
  'record_wellness_event',
  'save_to_workout_library',
  'ticket_create'
])

/** The adding tools whose entries from before an edit of this message are still saved. */
export function findKeptAdditions(messageMetadata: unknown): string[] {
  const changes = getJsonObject(messageMetadata as Prisma.JsonValue)?.keptChanges
  if (!Array.isArray(changes)) return []
  const names = (changes as KeptChange[]).map(({ toolName }) => toolName)
  return [...new Set(names)].filter((toolName) => ADDING_TOOLS.has(toolName))
}

/**
 * Makes these tools wait for the athlete, whatever the settings say: the note alone can't keep the
 * model from saving the same entry twice.
 */
export function askBeforeAddingAgain<T extends Record<string, any>>(tools: T, toolNames: unknown) {
  if (!Array.isArray(toolNames) || toolNames.length === 0) return tools
  return Object.fromEntries(
    Object.entries(tools).map(([toolName, definition]) => [
      toolName,
      toolNames.includes(toolName) ? { ...definition, needsApproval: async () => true } : definition
    ])
  ) as T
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
