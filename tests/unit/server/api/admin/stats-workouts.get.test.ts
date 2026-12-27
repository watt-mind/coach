import { beforeEach, describe, expect, it, vi } from 'vitest'
import handler from '../../../../../server/api/admin/stats/workouts.get'

const { getServerSessionMock, prismaMock } = vi.hoisted(() => ({
  getServerSessionMock: vi.fn(),
  prismaMock: {
    $queryRaw: vi.fn(),
    workout: {
      groupBy: vi.fn()
    }
  }
}))

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: getServerSessionMock
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: prismaMock
}))

describe('GET /api/admin/stats/workouts', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getServerSessionMock.mockResolvedValue({ user: { id: 'admin-1', isAdmin: true } })
  })

  it('excludes duplicates from canonical KPIs, breakdowns, and AI coverage and bounds daily trend by now', async () => {
    const rawQueries: string[] = []
    prismaMock.$queryRaw.mockImplementation(
      (strings: TemplateStringsArray, start: Date, now: Date) => {
        const sql = strings.join('?')
        rawQueries.push(sql)
        expect(start.getUTCHours()).toBe(0)
        expect(Math.floor((+now - +start) / 86400000)).toBe(29)
        return Promise.resolve([
          {
            daily: [{ date: now.toISOString().slice(0, 10), type: 'Ride', count: 12 }],
            total_all: BigInt(125),
            duplicates: BigInt(25),
            total_workouts: BigInt(100),
            total_distance: 500_000,
            total_duration: 36_000,
            total_tss: 4200,
            total_kj: 25_000,
            analyzed: BigInt(40)
          }
        ])
      }
    )

    prismaMock.workout.groupBy
      .mockResolvedValueOnce([{ type: 'Ride', _count: { id: 80 } }])
      .mockResolvedValueOnce([{ source: 'garmin', _count: { id: 60 } }])

    const res = await handler({} as any)

    expect(prismaMock.workout.groupBy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ by: ['type'], where: { isDuplicate: false } })
    )
    expect(prismaMock.workout.groupBy).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ by: ['source'], where: { isDuplicate: false } })
    )

    expect(prismaMock.$queryRaw.mock.calls[0]![3]?.sql).toContain('"manuallyEditedFields"')
    expect(rawQueries).toHaveLength(1)
    const dailySql = rawQueries[0]!
    expect(dailySql).toContain('"isDuplicate" = false')
    expect(dailySql).toContain('"createdAt" <=')
    expect(dailySql).toContain('"createdAt" >=')
    expect(dailySql).toContain('DATE("createdAt")')
    expect(res.workoutsByDay).toHaveLength(30)
    expect(res.workoutsByDay[28]?.count).toBe(0)
    expect(res.workoutsByDay[29]?.count).toBe(12)
    expect(res.duplicates).toEqual({ total: 125, duplicates: 25 })
    expect(res.global).toEqual({
      totalWorkouts: 100,
      totalDistanceKm: 500,
      totalDurationHours: 10,
      totalTss: 4200,
      totalKj: 25_000
    })
    expect(res.aiCoverage).toEqual({
      total: 100,
      analyzed: 40,
      percentage: 40
    })
  })
})
