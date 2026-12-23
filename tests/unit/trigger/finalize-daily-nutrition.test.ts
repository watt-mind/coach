import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  userFindMany,
  dispatchTask,
  loggerError,
  loggerWarn,
  loggerLog,
  finalizeDay,
  checkCriticalAlerts,
  getByDate
} = vi.hoisted(() => ({
  finalizeDay: vi.fn(),
  checkCriticalAlerts: vi.fn(),
  getByDate: vi.fn(),
  userFindMany: vi.fn(),
  dispatchTask: vi.fn(),
  loggerError: vi.fn(),
  loggerWarn: vi.fn(),
  loggerLog: vi.fn()
}))

vi.mock('../../../server/utils/db', () => ({
  prisma: {
    user: {
      findMany: userFindMany
    }
  }
}))

vi.mock('../../../server/utils/task-dispatcher', () => ({
  dispatchTask
}))

vi.mock('../../../server/utils/date', () => ({
  getUserTimezone: vi.fn(),
  getUserLocalDate: vi.fn(() => new Date('2026-07-28T00:00:00Z'))
}))

vi.mock('../../../server/utils/services/metabolicService', () => ({
  metabolicService: { finalizeDay, checkCriticalAlerts }
}))

vi.mock('../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getByDate }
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
    const result = await finalizeDailyNutritionCron.run()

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
})

describe('finalizeDailyNutritionTask', () => {
  const day = (value: string) => new Date(`${value}T00:00:00Z`)

  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
  })

  it('closes the local day that has ended and alerts for the new one', async () => {
    getByDate.mockResolvedValue({ endingGlycogenPercentage: 12 })

    const { finalizeDailyNutritionTask } = await import('../../../trigger/finalize-daily-nutrition')
    await (finalizeDailyNutritionTask as any).run({ userId: 'user-1' })

    expect(finalizeDay).toHaveBeenCalledWith('user-1', day('2026-07-27'))
    expect(getByDate).toHaveBeenCalledWith('user-1', day('2026-07-27'))
    expect(checkCriticalAlerts).toHaveBeenCalledWith('user-1', 12, day('2026-07-28'))
  })

  it('closes exactly the requested day', async () => {
    const { finalizeDailyNutritionTask } = await import('../../../trigger/finalize-daily-nutrition')
    await (finalizeDailyNutritionTask as any).run({ userId: 'user-1', date: '2026-07-20' })

    expect(finalizeDay).toHaveBeenCalledWith('user-1', day('2026-07-20'))
    expect(checkCriticalAlerts).not.toHaveBeenCalled()
  })
})
