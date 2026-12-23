import { describe, expect, it, vi } from 'vitest'
import { UserUniverseCollector } from '../../../../server/utils/data-management/collector'

vi.mock('../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamsToWorkouts: vi.fn()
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
