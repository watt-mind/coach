import { describe, expect, it, vi } from 'vitest'
import { UserUniverseCollector } from '../../../../server/utils/data-management/collector'
import { attachStreamsToWorkouts } from '../../../../server/utils/repositories/workoutStreamRepository'
import { createJsonStreamFromSections } from '../../../../server/utils/json-stream'

vi.mock('../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamsToWorkouts: vi.fn(async (workouts: object[]) => workouts)
}))

describe('UserUniverseCollector.collectAI (CW-871)', () => {
  it("exports all of the exporting user's memories, whatever their scope or status", async () => {
    const stored = [
      { id: 'm1', scope: 'GLOBAL', roomId: null, status: 'ACTIVE' },
      { id: 'm2', scope: 'ROOM', roomId: 'room-1', status: 'ARCHIVED' }
    ]
    const models = new Map<string, { findMany: ReturnType<typeof vi.fn> }>()
    const prisma = new Proxy(
      {},
      {
        get: (_target, name: string) => {
          if (!models.has(name)) {
            models.set(name, {
              findMany: vi.fn(async () => (name === 'userMemory' ? stored : []))
            })
          }
          return models.get(name)
        }
      }
    )

    const ai = await new UserUniverseCollector(prisma, 'user-1').collectAI()

    expect(ai.memories).toEqual(stored)
    expect(models.get('userMemory')!.findMany).toHaveBeenCalledWith({
      where: { userId: 'user-1' }
    })
  })
})

describe('UserUniverseCollector.collectSystem (CW-1163)', () => {
  it('describes connections and share links without their credentials', async () => {
    const rows: Record<string, unknown[]> = {
      integration: [
        {
          provider: 'strava',
          accessToken: 'access-1',
          refreshToken: 'refresh-1',
          externalUserId: '42',
          scope: 'read'
        },
        { provider: 'yazio', accessToken: 'me@example.com', refreshToken: 'password-1' }
      ],
      shareToken: [{ id: 's1', resourceType: 'REPORT', resourceId: 'r1', token: 'link-1' }]
    }
    const prisma = new Proxy(
      {},
      { get: (_target, name: string) => ({ findMany: async () => rows[name] ?? [] }) }
    )

    const system = await new UserUniverseCollector(prisma, 'user-1').collectSystem()

    expect(system.integrations).toEqual([
      { provider: 'strava', externalUserId: '42', scope: 'read' },
      { provider: 'yazio', username: 'me@example.com' }
    ])
    expect(system.shareTokens).toEqual([{ id: 's1', resourceType: 'REPORT', resourceId: 'r1' }])
  })
})

describe('UserUniverseCollector.collectActivities (CW-1224)', () => {
  it('reads workouts and files in batches', async () => {
    const rows = (count: number, prefix: string) =>
      Array.from({ length: count }, (_, i) => ({ id: `${prefix}${String(i).padStart(3, '0')}` }))
    const stored: Record<string, Array<{ id: string; isDuplicate?: boolean }>> = {
      workout: [
        ...rows(1, 'a').map((row) => ({ ...row, isDuplicate: true })),
        ...rows(60, 'b').map((row) => ({ ...row, isDuplicate: false }))
      ],
      fitFile: rows(7, 'f')
    }
    const takes: Record<string, number[]> = {}
    const prisma = new Proxy(
      {},
      {
        get: (_target, name: string) => ({
          findMany: async ({ where, take }: any) => {
            const found = (stored[name] ?? [])
              .filter((row) => !where.id || row.id > where.id.gt)
              .slice(0, take)
            if (take) (takes[name] ||= []).push(found.length)
            return found
          }
        })
      }
    )
    const collector = new UserUniverseCollector(prisma, 'user-1')
    vi.spyOn(collector, 'exportSections').mockReturnValue([
      { key: 'activities', collect: () => collector.collectActivities() }
    ])

    const activities = (await collector.bundle()).activities as any

    expect(activities.workouts).toEqual(stored.workout)
    expect(activities.fitFiles).toEqual(stored.fitFile)
    expect(takes).toEqual({
      workout: [50, 11],
      fitFile: [5, 2],
      workoutTemplate: [0],
      workoutTemplateFolder: [0],
      calendarNote: [0],
      plannedWorkout: [0],
      metricHistory: [0]
    })
  })
})

describe('UserUniverseCollector, the lists that keep growing (CW-1224)', () => {
  const rows = (count: number, extra: object = {}) =>
    Array.from({ length: count }, (_, i) => ({ id: String(i).padStart(4, '0'), ...extra }))
  const flat = {
    weeklyTrainingPlan: ['plans', 'weeklyTrainingPlans'],
    plannedWorkout: ['activities', 'plannedWorkouts'],
    workoutTemplate: ['activities', 'workoutTemplates'],
    workoutTemplateFolder: ['activities', 'workoutTemplateFolders'],
    calendarNote: ['activities', 'calendarNotes'],
    metricHistory: ['activities', 'metricHistory'],
    wellness: ['health', 'wellness'],
    dailyMetric: ['health', 'dailyMetrics'],
    dailyCheckin: ['health', 'dailyCheckins'],
    bodyMeasurementEntry: ['health', 'bodyMeasurementEntries'],
    athleteJourneyEvent: ['health', 'journeyEvents'],
    nutrition: ['nutrition', 'nutrition'],
    nutritionPlan: ['nutrition', 'nutritionPlans'],
    nutritionRecommendation: ['nutrition', 'nutritionRecommendations'],
    recommendation: ['ai', 'recommendations'],
    activityRecommendation: ['ai', 'activityRecommendations'],
    report: ['ai', 'reports'],
    scoreTrendExplanation: ['ai', 'scoreTrendExplanations'],
    userNotification: ['system', 'notifications'],
    syncQueue: ['system', 'syncQueue'],
    auditLog: ['system', 'auditLogs']
  }

  function database() {
    const stored: Record<string, Array<Record<string, any>>> = {
      ...Object.fromEntries(Object.keys(flat).map((model) => [model, rows(1100)])),
      chatRoom: rows(2, { name: 'room' }),
      chatMessage: [...rows(230, { roomId: '0000' })],
      chatTurn: rows(120, { roomId: '0000', events: [{ id: 'e' }], toolExecutions: [] })
    }
    const largest: Record<string, number> = {}
    const prisma = new Proxy(
      {},
      {
        get: (_target, name: string) => ({
          findUnique: async () => null,
          findMany: async ({ where, take }: any) => {
            const found = (stored[name] ?? [])
              .filter((row) => !where.id || row.id > where.id.gt)
              .filter((row) => !where.roomId || row.roomId === where.roomId)
              .slice(0, take)
            largest[name] = Math.max(largest[name] ?? 0, found.length)
            return found
          }
        })
      }
    )
    return { stored, largest, collector: new UserUniverseCollector(prisma, 'user-1') }
  }

  it('reads them in batches, chat rooms with their messages and turns too', async () => {
    const { stored, largest, collector } = database()

    let json = ''
    for await (const chunk of createJsonStreamFromSections(collector.exportSections())) {
      json += chunk
    }
    const exported = JSON.parse(json)

    for (const [model, [section, key]] of Object.entries(flat)) {
      expect(exported[section!][key!]).toEqual(stored[model])
      expect(largest[model], model).toBeLessThanOrEqual(500)
    }
    expect(exported.ai.rooms).toEqual([
      { ...stored.chatRoom![0], messages: stored.chatMessage, turns: stored.chatTurn },
      { ...stored.chatRoom![1], messages: [], turns: [] }
    ])
    expect(Object.keys(exported.ai.rooms[0])).toEqual(['id', 'name', 'messages', 'turns'])
    expect(largest.chatMessage).toBeLessThanOrEqual(100)
    expect(largest.chatTurn).toBeLessThanOrEqual(50)
  })

  it('hands the whole lists to callers that take the data at once', async () => {
    const { stored, collector } = database()

    const bundle = (await collector.bundle()) as any

    expect(bundle.system.auditLogs).toEqual(stored.auditLog)
    expect(bundle.ai.rooms[0].messages).toEqual(stored.chatMessage)
    expect(bundle.ai.rooms[0].turns).toEqual(stored.chatTurn)
  })
})

describe('UserUniverseCollector.collectSystem support tickets', () => {
  it("exports the athlete's own tickets and messages without staff notes", async () => {
    const calls = new Map<string, unknown>()
    const prisma = new Proxy(
      {},
      {
        get: (_target, name: string) => ({
          findMany: async (args: unknown) => {
            calls.set(name, args)
            return []
          }
        })
      }
    )

    const system = await new UserUniverseCollector(prisma, 'user-1').collectSystem()

    expect(system).toMatchObject({ bugReports: [], supportMessages: [] })
    expect(calls.get('bugReport')).toMatchObject({
      where: { userId: 'user-1' },
      omit: { metadata: true },
      include: { comments: { where: { type: 'MESSAGE' } } }
    })
    expect(calls.get('supportMessage')).toMatchObject({ where: { userId: 'user-1' } })
  })
})
it('exports links on reports belonging to this athlete', async () => {
  const findMany = vi.fn().mockResolvedValue([])
  const collector = new UserUniverseCollector(
    { userMemory: { findMany }, report: { findMany } },
    'a'
  )
  for await (const batch of (await collector.collectAI()).reports) expect(batch).toBeDefined()
  expect(findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { userId: 'a' },
      include: { workouts: true, nutrition: true }
    })
  )
})

it('exports the folders, favorites and sample weeks of the plan library', async () => {
  const findMany = vi.fn(async () => [])
  const collector = new UserUniverseCollector(
    {
      goal: { findMany },
      event: { findMany },
      trainingPlan: { findMany },
      trainingPlanFolder: { findMany: vi.fn(async () => [{ id: 'f' }]) },
      favoriteTrainingPlan: { findMany: vi.fn(async () => [{ id: 'fav' }]) },
      weeklyTrainingPlan: { findMany }
    },
    'a'
  )

  const plans = await collector.collectPlans()

  expect(plans).toMatchObject({ planFolders: [{ id: 'f' }], favoritePlans: [{ id: 'fav' }] })
  expect(findMany).toHaveBeenCalledWith(
    expect.objectContaining({ include: expect.objectContaining({ sampleWeeks: true }) })
  )
})

it('fails instead of leaving out recordings it could not read', async () => {
  const collector = new UserUniverseCollector(
    { workout: { findMany: async () => [{ id: 'w' }] } },
    'a'
  )
  vi.spyOn(collector, 'exportSections').mockReturnValue([
    { key: 'activities', collect: async () => ({ workouts: (collector as any).workoutBatches() }) }
  ])
  await collector.bundle()
  expect(attachStreamsToWorkouts).toHaveBeenLastCalledWith([{ id: 'w' }], {
    throwOnFailure: true,
    includeMetadataOnly: true
  })
})

it('leaves staff out of the audit log', async () => {
  const entries = [
    { id: '1', action: 'USER_LOGIN', ipAddress: '1.1.1.1', metadata: { isNewUser: true } },
    { id: '2', action: 'ADMIN_USER_ACCOUNT_DEACTIVATED', ipAddress: '2.2.2.2', metadata: {} },
    {
      id: '3',
      action: 'API_KEY_CREATED',
      ipAddress: '2.2.2.2',
      userAgent: 'x',
      metadata: { name: 'k', impersonation: { actorUserId: 'staff' } }
    }
  ]
  const prisma = new Proxy(
    {},
    {
      get: (_target, name: string) => ({
        findMany: async () => (name === 'auditLog' ? entries : [])
      })
    }
  )
  const collector = new UserUniverseCollector(prisma, 'a')
  const exported: unknown[] = []
  for await (const batch of (await collector.collectSystem()).auditLogs) exported.push(...batch)
  expect(exported).toEqual([
    entries[0],
    { id: '2', action: 'ADMIN_USER_ACCOUNT_DEACTIVATED' },
    { id: '3', action: 'API_KEY_CREATED', metadata: { name: 'k', impersonation: true } }
  ])
})

it('holds every workout once when a duplicate becomes the primary one meanwhile', async () => {
  const stored = Array.from({ length: 51 }, (_, i) => ({
    id: `w${String(i).padStart(2, '0')}`,
    isDuplicate: i === 1
  }))
  const findMany = async ({ where, take }: any) => {
    const found = stored
      .filter((row) => !where.id || row.id > where.id.gt)
      .filter((row) => where.isDuplicate === undefined || row.isDuplicate === where.isDuplicate)
      .slice(0, take)
      .map((row) => ({ ...row }))
    stored[0]!.isDuplicate = true
    stored[1]!.isDuplicate = false
    return found
  }
  const collector = new UserUniverseCollector({ workout: { findMany } }, 'a')
  const ids: string[] = []
  for await (const batch of (collector as any).workoutBatches()) {
    ids.push(...batch.map((row: { id: string }) => row.id))
  }
  expect(ids).toEqual(stored.map((row) => row.id))
})
