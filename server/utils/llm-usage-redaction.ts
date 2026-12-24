import type { Prisma } from '@prisma/client'

/** `LlmUsage` data that can describe a person. Tokens, cost, operation and timing are kept. */
export const REDACTED_LLM_USAGE = {
  promptFull: null,
  responseFull: null,
  promptPreview: null,
  responsePreview: null,
  errorMessage: null,
  feedbackText: null,
  entityId: null,
  turnId: null
} satisfies Prisma.LlmUsageUncheckedUpdateManyInput

/** Rows without a user, such as those of deleted accounts, that still have such data. */
export const ORPHANED_LLM_USAGE_WITH_CONTENT: Prisma.LlmUsageWhereInput = {
  userId: null,
  OR: Object.keys(REDACTED_LLM_USAGE).map((field) => ({ [field]: { not: null } }))
}
