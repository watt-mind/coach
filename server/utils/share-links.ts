import { prisma } from './db'

/**
 * What can be shared, the scopes an app needs for it, and the page of its links. A link hands the
 * resource to anyone who has it, so reading it alone is not enough.
 */
export const SHARE_TYPES = {
  WORKOUT: { scopes: ['workout:read', 'workout:write'], path: '/share/workouts' },
  PLANNED_WORKOUT: { scopes: ['workout:read', 'workout:write'], path: '/share/planned-workout' },
  NUTRITION: { scopes: ['nutrition:read', 'nutrition:write'], path: '/share/nutrition' },
  WELLNESS: { scopes: ['health:read', 'health:write'], path: '/share/wellness' },
  CHAT_ROOM: { scopes: ['chat:read', 'chat:write'], path: '/share/chat' },
  REPORT: { scopes: ['profile:read', 'profile:write'], path: '/share/profile' },
  TRAINING_PLAN: { scopes: ['plan:read', 'plan:write'], path: '/training-plans/access' }
} as const

export type ShareType = keyof typeof SHARE_TYPES

export const isShareType = (value: unknown): value is ShareType =>
  typeof value === 'string' && Object.hasOwn(SHARE_TYPES, value)

export function shareLinkUrl(type: ShareType, token: string, siteUrl?: string) {
  const base = (siteUrl || 'http://localhost:3000').replace(/\/+$/, '')
  return `${base}${SHARE_TYPES[type].path}/${token}`
}

/** Ends every link of a resource. Whoever opens one of them then reads that it is not valid. */
export async function endShareLinks(userId: string, type: ShareType, resourceId: string) {
  const [{ count }] = await prisma.$transaction([
    prisma.shareToken.deleteMany({ where: { userId, resourceType: type, resourceId } }),
    ...(type === 'WORKOUT'
      ? [
          prisma.workout.updateMany({
            where: { id: resourceId, userId, shareToken: { not: null } },
            data: { shareToken: null }
          })
        ]
      : [])
  ])
  return count
}

export type SharedResource = {
  resourceType: ShareType
  resourceId: string
  /** The name the athlete knows it by, or null when it only has a date or was deleted. */
  title: string | null
  /** Day of the resource, as an ISO date. */
  date: string | null
  url: string
  sharedAt: Date
  /** When the last of its links ends; null when one has no end. */
  expiresAt: Date | null
}

const toDay = (date: Date | null | undefined) => date?.toISOString().slice(0, 10) ?? null

/** Name and day of the shared resources, by `type:id`. */
async function describeResources(userId: string, idsByType: Map<ShareType, string[]>) {
  const found = new Map<string, { title: string | null; date: string | null }>()
  const of = (type: ShareType) => ({ id: { in: idsByType.get(type) ?? [] } })
  const add = (type: ShareType, id: string, title: string | null, date?: Date | null) =>
    found.set(`${type}:${id}`, { title: title || null, date: toDay(date) })

  const readers: Record<ShareType, () => Promise<unknown>> = {
    WORKOUT: async () => {
      const rows = await prisma.workout.findMany({
        where: { ...of('WORKOUT'), userId },
        select: { id: true, title: true, date: true }
      })
      rows.forEach((row) => add('WORKOUT', row.id, row.title, row.date))
    },
    PLANNED_WORKOUT: async () => {
      const rows = await prisma.plannedWorkout.findMany({
        where: { ...of('PLANNED_WORKOUT'), userId },
        select: { id: true, title: true, date: true }
      })
      rows.forEach((row) => add('PLANNED_WORKOUT', row.id, row.title, row.date))
    },
    NUTRITION: async () => {
      const rows = await prisma.nutrition.findMany({
        where: { ...of('NUTRITION'), userId },
        select: { id: true, date: true }
      })
      rows.forEach((row) => add('NUTRITION', row.id, null, row.date))
    },
    WELLNESS: async () => {
      const rows = await prisma.wellness.findMany({
        where: { ...of('WELLNESS'), userId },
        select: { id: true, date: true }
      })
      rows.forEach((row) => add('WELLNESS', row.id, null, row.date))
    },
    CHAT_ROOM: async () => {
      const rows = await prisma.chatRoom.findMany({
        where: { ...of('CHAT_ROOM'), users: { some: { userId } }, deletedAt: null },
        select: { id: true, name: true, createdAt: true }
      })
      rows.forEach((row) => add('CHAT_ROOM', row.id, row.name, row.createdAt))
    },
    REPORT: async () => {
      const rows = await prisma.report.findMany({
        where: { ...of('REPORT'), userId },
        select: { id: true, createdAt: true }
      })
      rows.forEach((row) => add('REPORT', row.id, null, row.createdAt))
    },
    TRAINING_PLAN: async () => {
      const rows = await prisma.trainingPlan.findMany({
        where: { ...of('TRAINING_PLAN'), userId },
        select: { id: true, name: true, startDate: true, goal: { select: { title: true } } }
      })
      rows.forEach((row) =>
        add('TRAINING_PLAN', row.id, row.name || row.goal?.title || null, row.startDate)
      )
    }
  }

  await Promise.all([...idsByType.keys()].map((type) => readers[type]()))
  return found
}

/** Everything of this athlete that somebody with a link can open now, the newest link first. */
export async function listSharedResources(
  userId: string,
  siteUrl?: string
): Promise<SharedResource[]> {
  const tokens = await prisma.shareToken.findMany({
    where: {
      userId,
      resourceType: { in: Object.keys(SHARE_TYPES) },
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }]
    },
    select: { resourceType: true, resourceId: true, token: true, createdAt: true, expiresAt: true },
    orderBy: { createdAt: 'desc' }
  })

  const shared = new Map<string, SharedResource>()
  const idsByType = new Map<ShareType, string[]>()
  for (const { resourceType, resourceId, token, createdAt, expiresAt } of tokens) {
    const type = resourceType as ShareType
    const key = `${type}:${resourceId}`
    const known = shared.get(key)
    if (known) {
      if (!expiresAt || (known.expiresAt && expiresAt > known.expiresAt)) {
        known.expiresAt = expiresAt
      }
      continue
    }
    idsByType.set(type, [...(idsByType.get(type) ?? []), resourceId])
    shared.set(key, {
      resourceType: type,
      resourceId,
      title: null,
      date: null,
      url: shareLinkUrl(type, token, siteUrl),
      sharedAt: createdAt,
      expiresAt
    })
  }

  const described = await describeResources(userId, idsByType)
  // A deleted resource has nothing left to open.
  return [...shared].flatMap(([key, item]) => {
    const details = described.get(key)
    return details ? [{ ...item, ...details }] : []
  })
}
