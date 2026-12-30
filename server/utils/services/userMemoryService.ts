import { isDeepStrictEqual } from 'node:util'
import type {
  Prisma,
  UserMemory,
  UserMemoryCategory,
  UserMemoryScope,
  UserMemorySource,
  UserMemoryStatus
} from '@prisma/client'
import { prisma } from '../db'
import { getJsonObject } from '../prisma-json'
import { containsText } from '../../../shared/text-filter'

export type MemoryCandidate = {
  scope: UserMemoryScope
  roomId?: string | null
  category: UserMemoryCategory
  content: string
  normalizedKey: string
  confidence: number
  source: UserMemorySource
  sensitive: boolean
  pinned?: boolean
  metadata?: Record<string, any>
  /** An existing memory that states the same instruction in other words. */
  restatesMemoryId?: string | null
  /** An existing memory that this statement makes untrue. */
  contradictsMemoryId?: string | null
}

const ACTIVE_MEMORY_STATUS: UserMemoryStatus = 'ACTIVE'
const PROMPT_GLOBAL_LIMIT = 8
const PROMPT_ROOM_LIMIT = 4
/** Prohibitions may take more than the usual global slots, so that none is dropped (CW-609). */
const PROMPT_PROHIBITION_LIMIT = 20
/** Slots kept for other global memories however many prohibitions there are. */
const PROMPT_MIN_OTHER_LIMIT = 4

/**
 * How long a TEMPORARY memory stays eligible for the prompt.
 *
 * TEMPORARY is the classifier's default bucket, so it collects things that are
 * only true for a few days — "HRV is 45ms today", "sore after Sunday's race",
 * "unavailable 19-25 July". Nothing ever expired them, so they kept their place
 * in the prompt indefinitely and crowded out durable facts: one athlete's
 * memory block still described soreness and a rest period from a race six weeks
 * earlier, which is why the coach kept treating a finished event as current.
 */
const TEMPORARY_MEMORY_TTL_DAYS = 30

function createServiceError(statusCode: number, message: string) {
  const error = new Error(message) as Error & {
    statusCode: number
    statusMessage: string
  }
  error.statusCode = statusCode
  error.statusMessage = message
  return error
}

function clampConfidence(value: number) {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0))
}

const MEMORY_KEY_LENGTH = 120

const wordsOf = (input: string) =>
  input
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}_\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()

function normalizeMemoryText(input: string) {
  const text = wordsOf(input)
  // Punctuation or emoji only: keep the content, so unrelated memories never
  // share an empty key.
  return text || input.trim()
}

export function normalizeMemoryKey(input: string) {
  // Cut by code point to avoid splitting a surrogate pair.
  return Array.from(normalizeMemoryText(input)).slice(0, MEMORY_KEY_LENGTH).join('')
}

type KeyedMemory = { normalizedKey: string; content: string }

// The key has no operators, but "< 200 W" and "> 200 W" say the opposite, and so does the same
// operator before another number.
const operatorsOf = (content: string) =>
  [...content.matchAll(/[<>=≤≥≠+]/g)]
    .map((match) => `${wordsOf(content.slice(0, match.index)).length}${match[0]}`)
    .join('')

/** The key holds only the start of a long memory, so equal keys are not enough for those. */
export function isSameMemory(left: KeyedMemory, right: KeyedMemory) {
  if (left.normalizedKey !== right.normalizedKey) return false
  if (operatorsOf(left.content) !== operatorsOf(right.content)) return false
  if (Array.from(left.normalizedKey).length < MEMORY_KEY_LENGTH) return true
  return normalizeMemoryText(left.content) === normalizeMemoryText(right.content)
}

export function inferMemoryCategory(content: string): UserMemoryCategory {
  const normalized = content.toLowerCase()

  if (
    /\b(prefer|likes?|dislikes?|favorite|usually|tend to|works best|best for me)\b/.test(normalized)
  ) {
    return 'PREFERENCE'
  }

  if (/\b(goal|training for|race|marathon|half marathon|triathlon|target|aim)\b/.test(normalized)) {
    return 'GOAL'
  }

  if (
    /\b(injury|injured|pain|avoid|cannot|can't|limit|sensitive|allergy|vegan|vegetarian)\b/.test(
      normalized
    )
  ) {
    return 'CONSTRAINT'
  }

  if (
    /\b(call me|my name is|i am|i'm|live in|timezone|schedule|coach me|keep replies)\b/.test(
      normalized
    )
  ) {
    return 'PROFILE'
  }

  if (/\b(reply|answers?|explain|tone|concise|brief|detailed|direct)\b/.test(normalized)) {
    return 'COMMUNICATION'
  }

  return 'TEMPORARY'
}

const PROHIBITION_CATEGORIES: ReadonlySet<UserMemoryCategory> = new Set<UserMemoryCategory>([
  'PREFERENCE',
  'CONSTRAINT',
  'COMMUNICATION'
])

// English, French, German, Spanish, Italian and Hungarian. A memory that is missed here is only
// ranked and saved like any other.
const PROHIBITION_PATTERN =
  /(?<!\p{L})(never|do not|don['’]t|must not|not allowed|forbidden|no longer|interdit\p{L}*|jamais|ne (plus|pas)|niemals|nie|verboten|nunca|prohibid[oa]|vietato|mai più|soha|tilos)(?!\p{L})/iu

/** An instruction about something the coach must not do. */
export function isProhibitionMemory(memory: { category: UserMemoryCategory; content: string }) {
  return PROHIBITION_CATEGORIES.has(memory.category) && PROHIBITION_PATTERN.test(memory.content)
}

export function isSensitiveMemoryContent(content: string) {
  return /\b(injury|injured|pain|medical|health|surgery|illness|allergy|menstru|pregnan|anxiety|depression)\b/i.test(
    content
  )
}

/**
 * True when a TEMPORARY memory has aged out of usefulness.
 *
 * Only TEMPORARY is subject to this — PREFERENCE, CONSTRAINT, GOAL, PROFILE and
 * COMMUNICATION describe durable facts and instructions and must never expire.
 * That distinction matters: the same athlete whose stale soreness notes caused
 * this bug had also told the coach to stop mentioning a race, and that
 * instruction is a PREFERENCE which has to survive.
 *
 * Pinned memories are exempt — pinning is an explicit "keep this".
 */
export function isStaleTemporaryMemory(
  memory: Pick<UserMemory, 'category' | 'pinned' | 'lastConfirmedAt' | 'updatedAt'>,
  now: Date = new Date()
) {
  if (memory.category !== 'TEMPORARY' || memory.pinned) return false

  const lastTouched = Math.max(
    memory.lastConfirmedAt ? new Date(memory.lastConfirmedAt).getTime() : 0,
    memory.updatedAt ? new Date(memory.updatedAt).getTime() : 0
  )
  if (!lastTouched) return false

  return now.getTime() - lastTouched > TEMPORARY_MEMORY_TTL_DAYS * 24 * 60 * 60 * 1000
}

function rankMemory(
  memory: Pick<UserMemory, 'pinned' | 'confidence' | 'lastConfirmedAt' | 'updatedAt'>
) {
  const confirmationBoost = memory.lastConfirmedAt
    ? new Date(memory.lastConfirmedAt).getTime() / 1e13
    : 0
  const updateBoost = memory.updatedAt ? new Date(memory.updatedAt).getTime() / 1e13 : 0
  return (memory.pinned ? 100 : 0) + memory.confidence * 10 + confirmationBoost + updateBoost
}

export function buildMemoryCandidate(input: {
  content: string
  source: UserMemorySource
  scope?: UserMemoryScope
  roomId?: string | null
  category?: UserMemoryCategory
  confidence?: number
  sensitive?: boolean
  pinned?: boolean
  metadata?: Record<string, any>
  restatesMemoryId?: string | null
  contradictsMemoryId?: string | null
}): MemoryCandidate {
  const content = input.content.trim()
  const category = input.category || inferMemoryCategory(content)
  const sensitive = input.sensitive ?? isSensitiveMemoryContent(content)
  return {
    scope: input.scope || 'GLOBAL',
    roomId: input.roomId || null,
    category,
    content,
    normalizedKey: normalizeMemoryKey(content),
    confidence: clampConfidence(input.confidence ?? 0.9),
    source: input.source,
    sensitive,
    pinned: !!input.pinned,
    metadata: input.metadata || {},
    ...(input.restatesMemoryId ? { restatesMemoryId: input.restatesMemoryId } : {}),
    ...(input.contradictsMemoryId ? { contradictsMemoryId: input.contradictsMemoryId } : {})
  }
}

/** A fact that only an extraction knows of: the athlete neither entered nor changed nor pinned it. */
function isUnconfirmedFact(memory: Pick<UserMemory, 'source' | 'pinned' | 'metadata'>) {
  return (
    memory.source === 'AUTO' && !memory.pinned && !getJsonObject(memory.metadata)?.changedByUser
  )
}

const sourceIdsOf = (metadata: unknown): string[] => {
  const ids = getJsonObject(metadata as Prisma.JsonValue)?.sourceMessageIds
  return Array.isArray(ids) ? (ids as string[]) : []
}

/**
 * A memory that is stated again rests on both messages. When the messages of one statement are not
 * known, none are noted: an edit of the other message must not take the memory away.
 */
const mergeSources = (existing: unknown, added: unknown) => {
  const [earlier, later] = [sourceIdsOf(existing), sourceIdsOf(added)]
  const times = [statedAtOf(existing), statedAtOf(added)].filter((time) => !Number.isNaN(time))
  return {
    sourceMessageIds:
      earlier.length > 0 && later.length > 0 ? [...new Set([...earlier, ...later])] : [],
    ...(times.length > 0 ? { statedAt: new Date(Math.max(...times)).toISOString() } : {})
  }
}

/** Facts that would do harm if a wrong match of the extraction took them away. */
const isSafetyFact = (memory: Pick<UserMemory, 'category' | 'content' | 'sensitive'>) =>
  memory.sensitive ||
  memory.category === 'CONSTRAINT' ||
  isSensitiveMemoryContent(memory.content) ||
  isProhibitionMemory(memory)

/** When the athlete said it. Memories from before this was noted have only the date of their save. */
const statedAtOf = (metadata: unknown, savedAt?: Date) => {
  const statedAt = getJsonObject(metadata as Prisma.JsonValue)?.statedAt
  return typeof statedAt === 'string' ? Date.parse(statedAt) : (savedAt?.getTime() ?? NaN)
}

type ReplacedFact = Pick<
  UserMemory,
  'content' | 'normalizedKey' | 'category' | 'confidence' | 'sensitive'
> & {
  metadata: Prisma.InputJsonObject
  // Missing in what was replaced before they were kept
  updatedAt?: string
  lastConfirmedAt?: string | null
}

/** A restored fact keeps its age: a temporary one must not count as new again. */
function restoredFact(fact: ReplacedFact, savedAt: Date) {
  const statedAt = statedAtOf(fact.metadata, savedAt)
  return {
    ...fact,
    updatedAt: fact.updatedAt ?? (Number.isNaN(statedAt) ? undefined : new Date(statedAt)),
    lastConfirmedAt: fact.lastConfirmedAt ?? null
  }
}

/**
 * The latest fact that this one replaced and that does not rest only on the removed messages. The
 * facts that it had replaced in turn are cleared of those messages as well.
 */
function findReplacedFact(metadata: unknown, removedIds: Set<string>): ReplacedFact | null {
  const replaced = getJsonObject(metadata as Prisma.JsonValue)?.replacedFact as
    ReplacedFact | undefined
  if (!replaced) return null
  const sources = sourceIdsOf(replaced.metadata)
  const remaining = sources.filter((id) => !removedIds.has(id))
  if (sources.length > 0 && remaining.length === 0)
    return findReplacedFact(replaced.metadata, removedIds)
  return {
    ...replaced,
    metadata: {
      ...withoutRemoved(replaced.metadata, removedIds),
      sourceMessageIds: remaining
    } as Prisma.InputJsonObject
  }
}

/** The metadata without what its replacement history took from the removed messages. */
function withoutRemoved(metadata: unknown, removedIds: Set<string>) {
  const { replacedFact, ...rest } = getJsonObject(metadata as Prisma.JsonValue) ?? {}
  const earlier = findReplacedFact(metadata, removedIds)
  return { ...rest, ...(earlier && { replacedFact: earlier }) }
}

function visibleInRoom(roomId?: string | null): Prisma.UserMemoryWhereInput {
  return roomId
    ? { OR: [{ scope: 'GLOBAL' }, { scope: 'ROOM', roomId }] }
    : { scope: 'GLOBAL' as UserMemoryScope }
}

class UserMemoryService {
  /** Makes saves of one user's memories take turns, so that two cannot both insert the same one. */
  async lockUserMemories(tx: Prisma.TransactionClient, userId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`user-memory:${userId}`}))`
  }

  async listMemories(params: {
    userId: string
    scope?: UserMemoryScope
    roomId?: string | null
    /** Global memories and those of this room. Without a room, only global ones. */
    visibleInRoom?: string | null
    includeDeleted?: boolean
  }) {
    return await prisma.userMemory.findMany({
      where: {
        userId: params.userId,
        ...(params.scope ? { scope: params.scope } : {}),
        ...(params.roomId !== undefined
          ? params.roomId
            ? { roomId: params.roomId }
            : { roomId: null }
          : {}),
        // Apart from `scope`, which it must not replace.
        ...(params.visibleInRoom !== undefined
          ? { AND: [visibleInRoom(params.visibleInRoom)] }
          : {}),
        ...(params.includeDeleted ? {} : { status: ACTIVE_MEMORY_STATUS })
      },
      orderBy: [{ pinned: 'desc' }, { confidence: 'desc' }, { updatedAt: 'desc' }]
    })
  }

  async getMemoryById(userId: string, memoryId: string) {
    return await prisma.userMemory.findFirst({
      where: {
        id: memoryId,
        userId
      }
    })
  }

  async saveMemory(
    userId: string,
    candidate: MemoryCandidate,
    options: { touchConfirmedAt?: boolean; tx?: Prisma.TransactionClient } = {}
  ) {
    const write = async (tx: Prisma.TransactionClient) => {
      await this.lockUserMemories(tx, userId)
      return this.writeMemory(tx, userId, candidate, options)
    }
    return options.tx ? write(options.tx) : prisma.$transaction(write)
  }

  private async writeMemory(
    db: Prisma.TransactionClient,
    userId: string,
    candidate: MemoryCandidate,
    options: { touchConfirmedAt?: boolean }
  ) {
    const now = new Date()
    const sameOwner = {
      userId,
      scope: candidate.scope,
      roomId: candidate.scope === 'ROOM' ? candidate.roomId || null : null
    }
    const repeats = (
      await db.userMemory.findMany({
        where: { userId, normalizedKey: candidate.normalizedKey },
        orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }]
      })
    ).filter((memory) => isSameMemory(memory, candidate))
    const exact =
      repeats.find(
        (memory) =>
          memory.status !== 'DELETED' &&
          memory.scope === sameOwner.scope &&
          (memory.roomId ?? null) === sameOwner.roomId
      ) ?? null

    // Only the athlete can bring back what they removed.
    if (candidate.source === 'AUTO' && exact?.status !== ACTIVE_MEMORY_STATUS) {
      const forgotten = repeats.find(
        (memory) =>
          memory.status !== ACTIVE_MEMORY_STATUS &&
          (memory.scope === 'GLOBAL' ||
            candidate.scope === 'GLOBAL' ||
            memory.roomId === sameOwner.roomId)
      )
      if (forgotten) return { memory: forgotten, created: false, updated: false }
    }

    // A reworded prohibition replaces the one it repeats. Both must read as prohibitions, so a
    // wrong match cannot overwrite any other kind of memory.
    let restated: UserMemory | null = null
    if (!exact && candidate.restatesMemoryId && isProhibitionMemory(candidate)) {
      const match = await db.userMemory.findFirst({
        where: { ...sameOwner, id: candidate.restatesMemoryId, status: ACTIVE_MEMORY_STATUS }
      })
      if (match && isProhibitionMemory(match)) restated = match
    }
    const existing = exact || restated

    // The newer statement counts. An extraction can also read older messages again.
    const statedAt = statedAtOf(candidate.metadata)
    if (
      !existing &&
      candidate.source === 'AUTO' &&
      candidate.contradictsMemoryId &&
      !Number.isNaN(statedAt)
    ) {
      const outdated = await db.userMemory.findFirst({
        where: { ...sameOwner, id: candidate.contradictsMemoryId, status: ACTIVE_MEMORY_STATUS }
      })
      const outdatedAt = statedAtOf(outdated?.metadata, outdated?.updatedAt)
      // One message can replace a fact with two new ones. The second is saved beside the first.
      const isSameStatement = statedAt === outdatedAt
      if (outdated && isUnconfirmedFact(outdated) && !isSafetyFact(outdated) && !isSameStatement) {
        if (statedAt < outdatedAt) return { memory: outdated, created: false, updated: false }

        const memory = await db.userMemory.update({
          where: { id: outdated.id },
          data: {
            content: candidate.content,
            normalizedKey: candidate.normalizedKey,
            category: candidate.category,
            confidence: candidate.confidence,
            sensitive: candidate.sensitive,
            lastConfirmedAt: now,
            metadata: {
              ...candidate.metadata,
              previousContents: [
                ...((outdated.metadata as any)?.previousContents || []),
                outdated.content
              ],
              // Comes back when the message that replaced it is edited or deleted.
              replacedFact: {
                content: outdated.content,
                normalizedKey: outdated.normalizedKey,
                category: outdated.category,
                confidence: outdated.confidence,
                sensitive: outdated.sensitive,
                metadata: outdated.metadata,
                updatedAt: outdated.updatedAt?.toISOString(),
                lastConfirmedAt: outdated.lastConfirmedAt?.toISOString() ?? null
              }
            } as Prisma.InputJsonValue
          }
        })
        return { memory, created: false, updated: true }
      }
    }

    const data: Prisma.UserMemoryUncheckedCreateInput = {
      userId,
      scope: candidate.scope,
      roomId: candidate.scope === 'ROOM' ? candidate.roomId || null : null,
      category: candidate.category,
      content: candidate.content,
      normalizedKey: candidate.normalizedKey,
      confidence: candidate.confidence,
      source: candidate.source,
      status: 'ACTIVE',
      pinned: !!candidate.pinned,
      sensitive: candidate.sensitive,
      lastConfirmedAt: options.touchConfirmedAt ? now : null,
      metadata: candidate.metadata || {}
    }

    if (!existing) {
      return {
        memory: await db.userMemory.create({ data }),
        created: true,
        updated: false
      }
    }

    // What the athlete saved themselves is only confirmed by an automatic extraction, not replaced.
    if (candidate.source === 'AUTO' && existing.source !== 'AUTO') {
      const memory = await db.userMemory.update({
        where: { id: existing.id },
        data: { lastConfirmedAt: now }
      })
      return { memory, created: false, updated: true }
    }

    const memory = await db.userMemory.update({
      where: { id: existing.id },
      data: {
        ...(restated ? { normalizedKey: candidate.normalizedKey, lastConfirmedAt: now } : {}),
        content: candidate.content,
        // An extraction must not make a lasting memory expire
        category:
          candidate.source === 'AUTO' && candidate.category === 'TEMPORARY'
            ? existing.category
            : candidate.category,
        confidence: Math.max(existing.confidence, candidate.confidence),
        source: candidate.source,
        status: 'ACTIVE',
        pinned: existing.pinned || !!candidate.pinned,
        sensitive: existing.sensitive || candidate.sensitive,
        roomId: candidate.scope === 'ROOM' ? candidate.roomId || null : null,
        metadata: {
          ...(((existing.metadata as any) || {}) ?? {}),
          ...candidate.metadata,
          ...mergeSources(existing.metadata, candidate.metadata),
          // Kept so that a wrong match can be undone.
          ...(restated
            ? {
                previousContents: [
                  ...((restated.metadata as any)?.previousContents || []),
                  restated.content
                ]
              }
            : {})
        } as Prisma.InputJsonValue,
        ...(options.touchConfirmedAt ? { lastConfirmedAt: now } : {})
      }
    })

    return {
      memory,
      created: false,
      updated: true
    }
  }

  async updateMemory(
    userId: string,
    memoryId: string,
    patch: Partial<MemoryCandidate> & {
      status?: UserMemoryStatus
    },
    /** Returns null, without saving anything, for a memory that was deleted or archived. */
    { onlyActive = false }: { onlyActive?: boolean } = {}
  ) {
    const existing = await this.getMemoryById(userId, memoryId)
    if (!existing) {
      throw createServiceError(404, 'Memory not found.')
    }
    if (onlyActive && existing.status !== ACTIVE_MEMORY_STATUS) return null

    const content = typeof patch.content === 'string' ? patch.content.trim() : existing.content

    const update = prisma.userMemory.update({
      where: { id: memoryId, ...(onlyActive && { status: ACTIVE_MEMORY_STATUS }) },
      data: {
        ...(patch.scope ? { scope: patch.scope } : {}),
        ...(patch.scope === 'ROOM'
          ? { roomId: patch.roomId || existing.roomId || null }
          : patch.scope === 'GLOBAL'
            ? { roomId: null }
            : {}),
        ...(patch.category ? { category: patch.category } : {}),
        ...(typeof patch.content === 'string'
          ? {
              content,
              normalizedKey: normalizeMemoryKey(content)
            }
          : {}),
        ...(typeof patch.confidence === 'number'
          ? { confidence: clampConfidence(patch.confidence) }
          : {}),
        ...(patch.source ? { source: patch.source } : {}),
        ...(patch.status ? { status: patch.status } : {}),
        ...(typeof patch.pinned === 'boolean' ? { pinned: patch.pinned } : {}),
        ...(typeof patch.sensitive === 'boolean' ? { sensitive: patch.sensitive } : {}),
        // Only the athlete changes a memory this way, so it no longer depends on its messages.
        metadata: {
          ...(patch.metadata ?? getJsonObject(existing.metadata)),
          changedByUser: true
        } as Prisma.InputJsonValue,
        ...(patch.source === 'USER_EXPLICIT' || patch.source === 'MANUAL_UI'
          ? { lastConfirmedAt: new Date() }
          : {})
      }
    })
    return await update.catch((error) => {
      if (onlyActive && error?.code === 'P2025') return null
      throw error
    })
  }

  /**
   * Removes the automatic facts whose only sources are these messages, because they were edited or
   * deleted. A fact that one of them had replaced comes back. Deleted for good, unlike a memory that
   * the athlete removes, so that an extraction can save the fact again when the new text still
   * states it.
   *
   * `discardedIds` are later messages that go only because an earlier one is answered again. The
   * athlete took nothing back in them, so an allergy, an injury or a limit stays.
   */
  async removeFactsOfMessages(
    tx: Prisma.TransactionClient,
    userId: string,
    messageIds: string[],
    discardedIds: string[] = []
  ) {
    await this.lockUserMemories(tx, userId)
    const removedIds = new Set([...messageIds, ...discardedIds])
    const memories = await tx.userMemory.findMany({
      where: { userId, source: 'AUTO', status: ACTIVE_MEMORY_STATUS }
    })
    const outdatedIds: string[] = []
    for (const memory of memories) {
      const sources = sourceIdsOf(memory.metadata)
      const remaining = sources.filter((id) => !removedIds.has(id))
      const metadata = withoutRemoved(memory.metadata, removedIds) as Prisma.InputJsonObject
      if (remaining.length === sources.length || !isUnconfirmedFact(memory)) {
        // What it replaced must not come back from a message that no longer says it
        if (!isDeepStrictEqual(metadata, getJsonObject(memory.metadata) ?? {})) {
          await tx.userMemory.update({
            where: { id: memory.id },
            data: { metadata, updatedAt: memory.updatedAt }
          })
        }
        continue
      }
      const isTakenBack = sources.some((id) => messageIds.includes(id))
      if (remaining.length === 0 && (isTakenBack || !isSafetyFact(memory))) {
        const replaced = findReplacedFact(memory.metadata, removedIds)
        if (replaced)
          await tx.userMemory.update({
            where: { id: memory.id },
            data: restoredFact(replaced, memory.createdAt)
          })
        else outdatedIds.push(memory.id)
        continue
      }
      await tx.userMemory.update({
        where: { id: memory.id },
        data: {
          metadata: { ...metadata, sourceMessageIds: remaining },
          // It drives the expiry of temporary memories.
          updatedAt: memory.updatedAt
        }
      })
    }
    if (outdatedIds.length > 0) {
      await tx.userMemory.deleteMany({ where: { id: { in: outdatedIds } } })
    }
  }

  async softDeleteMemory(userId: string, memoryId: string) {
    const existing = await this.getMemoryById(userId, memoryId)
    if (!existing) {
      throw createServiceError(404, 'Memory not found.')
    }

    return await prisma.userMemory.update({
      where: { id: memoryId },
      data: {
        status: 'DELETED'
      }
    })
  }

  async forgetByContent(params: { userId: string; content: string; roomId?: string | null }) {
    const normalized = normalizeMemoryKey(params.content)
    const wanted = { normalizedKey: normalized, content: params.content }
    const found = await prisma.userMemory.findMany({
      where: {
        userId: params.userId,
        status: 'ACTIVE',
        AND: [
          {
            OR: [{ normalizedKey: normalized }, { content: containsText(params.content) }]
          },
          ...(params.roomId
            ? [{ OR: [{ roomId: params.roomId }, { scope: 'GLOBAL' as UserMemoryScope }] }]
            : [])
        ]
      },
      orderBy: [{ pinned: 'desc' }, { updatedAt: 'desc' }]
    })

    const matches = found.filter(
      (memory) =>
        memory.normalizedKey !== normalized ||
        isSameMemory(memory, wanted) ||
        memory.content.toLowerCase().includes(params.content.toLowerCase())
    )

    if (matches.length === 0) {
      return { status: 'not_found' as const, matches: [] }
    }

    if (matches.length > 1) {
      return { status: 'ambiguous' as const, matches }
    }

    const memory = await prisma.userMemory.update({
      where: { id: matches[0]!.id },
      data: { status: 'ARCHIVED' }
    })

    return { status: 'archived' as const, matches: [memory] }
  }

  async getRoomMemoryState(userId: string, roomId: string) {
    const [room, memories] = await Promise.all([
      prisma.chatRoom.findFirst({
        where: {
          id: roomId,
          users: {
            some: {
              userId
            }
          }
        },
        select: {
          id: true,
          metadata: true
        }
      }),
      this.listMemories({
        userId,
        scope: 'ROOM',
        roomId
      })
    ])

    if (!room) {
      throw createServiceError(404, 'Room not found or access denied')
    }

    const metadata = (room.metadata as any) || {}
    return {
      historySummary: typeof metadata.historySummary === 'string' ? metadata.historySummary : '',
      lastSummarizedAt:
        typeof metadata.lastSummarizedAt === 'string' ? metadata.lastSummarizedAt : null,
      memories
    }
  }

  async composePromptMemoryBlock(params: {
    userId: string
    roomId?: string | null
    memoryEnabled?: boolean
  }) {
    if (params.memoryEnabled === false) {
      return {
        globalBlock: '',
        roomBlock: ''
      }
    }

    // Stale TEMPORARY memories are dropped from the prompt only. They stay in
    // the store and remain visible to the memory management tools, so nothing
    // the athlete saved silently disappears from their view.
    const now = new Date()
    const promptEligible = (memories: UserMemory[]) =>
      memories.filter((memory) => !isStaleTemporaryMemory(memory, now))

    const [rawGlobal, rawRoom] = await Promise.all([
      this.listMemories({
        userId: params.userId,
        scope: 'GLOBAL',
        roomId: null
      }),
      params.roomId
        ? this.listMemories({
            userId: params.userId,
            scope: 'ROOM',
            roomId: params.roomId
          })
        : Promise.resolve([])
    ])

    const rankedGlobal = promptEligible(rawGlobal).sort(
      (left, right) => rankMemory(right) - rankMemory(left)
    )
    const prohibitions = rankedGlobal.filter(isProhibitionMemory).slice(0, PROMPT_PROHIBITION_LIMIT)
    const others = rankedGlobal
      .filter((memory) => !isProhibitionMemory(memory))
      .slice(0, Math.max(PROMPT_MIN_OTHER_LIMIT, PROMPT_GLOBAL_LIMIT - prohibitions.length))
    const globalMemories = [...prohibitions, ...others]

    const roomMemories = promptEligible(rawRoom)
      .sort((left, right) => rankMemory(right) - rankMemory(left))
      .slice(0, PROMPT_ROOM_LIMIT)

    // Raw UPDATE touches only lastUsedAt so updatedAt (which drives TEMPORARY expiry) is preserved.
    const usedIds = [...globalMemories, ...roomMemories].map(({ id }) => id)
    if (usedIds.length > 0) {
      const usedAt = new Date()
      await prisma.$executeRaw`
        UPDATE "UserMemory"
        SET "lastUsedAt" = ${usedAt}
        WHERE "id" = ANY(${usedIds})
      `
    }

    return {
      globalBlock: globalMemories.length
        ? ['## Cross-Chat Memory', ...globalMemories.map((memory) => `- ${memory.content}`)].join(
            '\n'
          )
        : '',
      roomBlock: roomMemories.length
        ? ['## This Chat Memory', ...roomMemories.map((memory) => `- ${memory.content}`)].join('\n')
        : ''
    }
  }

  async saveMemoryCandidates(params: {
    userId: string
    candidates: MemoryCandidate[]
    tx?: Prisma.TransactionClient
  }) {
    const saved: UserMemory[] = []
    for (const candidate of params.candidates) {
      const result = await this.saveMemory(params.userId, candidate, { tx: params.tx })
      if (result.created || result.updated) saved.push(result.memory)
    }

    return saved
  }
}

export const userMemoryService = new UserMemoryService()
