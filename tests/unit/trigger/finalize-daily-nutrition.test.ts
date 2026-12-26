import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  userFindMany,
  nutritionFindFirst,
  dispatchTask,
  loggerError,
  loggerWarn,
  loggerLog,
  finalizeDay,
  getUserTimezoneMock,
  getUserLocalDateMock
} = vi.hoisted(() => ({
  finalizeDay: vi.fn(),
  userFindMany: vi.fn(),
  nutritionFindFirst: vi.fn(),
  dispatchTask: vi.fn(),
  loggerError: vi.fn(),
  loggerWarn: vi.fn(),
  loggerLog: vi.fn(),
  getUserTimezoneMock: vi.fn().mockResolvedValue('UTC'),
  getUserLocalDateMock: vi.fn(() => new Date('2026-07-28T00:00:00Z'))
}))

vi.mock('../../../server/utils/db', () => ({
  prisma: {
    user: {
      findMany: userFindMany
    },
    nutrition: { findFirst: nutritionFindFirst }
  }
}))

vi.mock('../../../server/utils/task-dispatcher', () => ({
  dispatchTask
}))

vi.mock('../../../server/utils/date', () => ({
  DEFAULT_TIMEZONE: 'UTC',
  getUserTimezone: getUserTimezoneMock,
  getUserLocalDate: getUserLocalDateMock
}))

vi.mock('../../../server/utils/services/metabolicService', () => ({
  metabolicService: { finalizeDay }
}))

vi.mock('@trigger.dev/sdk/v3', () => ({
  logger: {
    log: loggerLog,
    warn: loggerWarn,
    error: loggerError
  },
  task: vi.fn().mockImplementation((config) => ({
    run: config.run,
    id: config.id
  })),
  schedules: {
    task: vi.fn().mockImplementation((config) => ({
      run: config.run,
      id: config.id
    }))
  }
}))

describe('finalizeDailyNutritionCron', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
  })

  it('continues dispatching after a mid-batch failure and reports partial counts', async () => {
    userFindMany.mockResolvedValue([{ id: 'user-1' }, { id: 'user-2' }, { id: 'user-3' }])
    dispatchTask
      .mockResolvedValueOnce({ id: 'run-1' })
      .mockRejectedValueOnce(new Error('dispatch failed'))
      .mockResolvedValueOnce({ id: 'run-3' })

    const { finalizeDailyNutritionCron } = await import('../../../trigger/finalize-daily-nutrition')
    const result = await (finalizeDailyNutritionCron as any).run()

    expect(dispatchTask).toHaveBeenCalledTimes(3)
    expect(dispatchTask).toHaveBeenNthCalledWith(1, 'finalize-daily-nutrition', {
      userId: 'user-1'
    })
    expect(dispatchTask).toHaveBeenNthCalledWith(2, 'finalize-daily-nutrition', {
      userId: 'user-2'
    })
    expect(dispatchTask).toHaveBeenNthCalledWith(3, 'finalize-daily-nutrition', {
      userId: 'user-3'
    })
    expect(loggerError).toHaveBeenCalledWith(
      'Failed to dispatch finalize-daily-nutrition',
      expect.objectContaining({ userId: 'user-2' })
    )
    expect(result).toEqual({
      success: false,
      count: 3,
      dispatchedCount: 2,
      failedCount: 1
    })
  })

  it('selects and forwards each user timezone in the dispatched payload', async () => {
    userFindMany.mockResolvedValue([
      { id: 'user-1', timezone: 'Europe/Budapest' },
      { id: 'user-2', timezone: null }
    ])
    dispatchTask.mockResolvedValue({ id: 'run-1' })

    const { finalizeDailyNutritionCron } = await import('../../../trigger/finalize-daily-nutrition')
    await (finalizeDailyNutritionCron as any).run()

    expect(userFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: { id: true, timezone: true }
      })
    )
    expect(dispatchTask).toHaveBeenNthCalledWith(1, 'finalize-daily-nutrition', {
      userId: 'user-1',
      timezone: 'Europe/Budapest'
    })
    expect(dispatchTask).toHaveBeenNthCalledWith(2, 'finalize-daily-nutrition', {
      userId: 'user-2'
    })
  })
})

describe('finalizeDailyNutritionTask', () => {
  const day = (value: string) => new Date(`${value}T00:00:00Z`)

  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
  })

  it('closes the local day that has ended', async () => {
    const { finalizeDailyNutritionTask } = await import('../../../trigger/finalize-daily-nutrition')
    await (finalizeDailyNutritionTask as any).run({ userId: 'user-1' })

    expect(finalizeDay).toHaveBeenCalledWith('user-1', day('2026-07-27'))
  })

  it('makes up for missed nights, oldest day first', async () => {
    nutritionFindFirst.mockResolvedValueOnce({ date: day('2026-07-24') })
    const { finalizeDailyNutritionTask } = await import('../../../trigger/finalize-daily-nutrition')
    await (finalizeDailyNutritionTask as any).run({ userId: 'user-1' })

    expect(finalizeDay.mock.calls.map(([, date]) => date)).toEqual([
      day('2026-07-25'),
      day('2026-07-26'),
      day('2026-07-27')
    ])
  })

  it('uses the timezone passed from the cron payload without querying the database', async () => {
    const { finalizeDailyNutritionTask } = await import('../../../trigger/finalize-daily-nutrition')
    await (finalizeDailyNutritionTask as any).run({
      userId: 'user-1',
      timezone: 'America/Los_Angeles'
    })

    expect(getUserTimezoneMock).not.toHaveBeenCalled()
    expect(getUserLocalDateMock).toHaveBeenCalledWith('America/Los_Angeles')
    expect(finalizeDay).toHaveBeenCalledWith('user-1', day('2026-07-27'))
  })

  it('closes exactly the requested day', async () => {
    const { finalizeDailyNutritionTask } = await import('../../../trigger/finalize-daily-nutrition')
    await (finalizeDailyNutritionTask as any).run({ userId: 'user-1', date: '2026-07-20' })

    expect(finalizeDay).toHaveBeenCalledWith('user-1', day('2026-07-20'))
  })
})
