import type { Prisma } from '@prisma/client'
import { getJsonObject, toPrismaInputJsonValue } from '../prisma-json'
import { getToolResultError } from './tool-execution'
import { CHAT_TOOL_EXECUTION_STATUS, isMutatingChatTool } from './turns'

/** A change of an answer that was discarded when the athlete edited their message. */
type KeptChange = {
  /** The tool execution, and when it started. Missing in changes that were kept before both were stored. */
  id?: string
  at?: string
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
    select: {
      id: true,
      createdAt: true,
      toolName: true,
      status: true,
      result: true,
      metadata: true
    }
  })

  return executions.flatMap(({ id, createdAt, toolName, status, result, metadata }) => {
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
        id,
        at: createdAt.toISOString(),
        toolName,
        args: details.args,
        ...(status === CHAT_TOOL_EXECUTION_STATUS.STARTED ? { uncertain: true } : { result })
      }
    ]
  })
}

const readKeptChanges = (messageMetadata: unknown) => {
  const changes = getJsonObject(messageMetadata as Prisma.JsonValue)?.keptChanges
  return Array.isArray(changes) ? (changes as KeptChange[]) : []
}

const changeKey = ({ id, toolName, args, result }: KeptChange) =>
  id ?? JSON.stringify([toolName, args, result])

/**
 * Adds the changes to the metadata of the edited message, after those of an earlier edit. Messages
 * removed by the edit hand over the changes that they kept themselves.
 */
export function keepChanges(
  messageMetadata: Record<string, any>,
  changes: KeptChange[],
  removedMessages: { metadata: unknown; createdAt: Date }[]
) {
  const earlier = readKeptChanges(messageMetadata)
  const seen = new Set(earlier.map(changeKey))
  const added: KeptChange[] = []
  const handedOver = removedMessages.map(({ metadata, createdAt }) =>
    readKeptChanges(metadata).map((change) => ({
      ...change,
      at: change.at ?? createdAt.toISOString()
    }))
  )
  // A retry copies the kept changes of its question, so the same one can be in several messages.
  // Within one message, equal changes without an id are separate entries.
  for (const source of [...handedOver, changes]) {
    const isNew = source.filter((change) => !seen.has(changeKey(change)))
    isNew.forEach((change) => seen.add(changeKey(change)))
    added.push(...isNew)
  }
  if (added.length === 0) return messageMetadata

  added.sort((a, b) => Date.parse(a.at!) - Date.parse(b.at!))
  return {
    ...messageMetadata,
    keptChanges: toPrismaInputJsonValue([...earlier, ...added].slice(-MAX_KEPT_CHANGES))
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
  const names = readKeptChanges(messageMetadata).map(({ toolName }) => toolName)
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
  const changes = readKeptChanges(messageMetadata)
  if (changes.length === 0) return null

  const lines = changes.map(
    ({ toolName, args, result, uncertain }, index) =>
      `${index + 1}. ${toolName} with ${describe(args)}: ${
        uncertain ? 'may have been saved, check it first' : `saved, result ${describe(result)}`
      }`
  )
  return `[Note from the app, not written by the user: the user edited this message. The answer to its earlier version is gone, but the changes it made are still saved, in this order (a later one can have replaced or removed an earlier one):
${lines.join('\n')}
Do not save the same thing again. When the edited message corrects one of these changes, update or remove the saved entry by its id; read the current data first if you don't have the id. When it is unclear whether the user wants an additional entry, ask before you add one.]`
}
