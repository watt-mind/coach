import { beforeEach, describe, expect, it, vi } from 'vitest'
import { exportNutritionToIntervals } from '../../../../../server/utils/services/intervalsNutritionExport'

const db = vi.hoisted(() => ({
  integrations: [] as any[],
  days: [] as any[],
  exports: new Map<string, any>()
}))
const remote = vi.hoisted(() => ({ days: {} as Record<string, any>, puts: [] as any[] }))

vi.mock('@prisma/client', async (original) => {
  const actual = await original<any>()
  return { ...actual, Prisma: { ...actual.Prisma, DbNull: null } }
})
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    integration: { findMany: vi.fn(async () => db.integrations) },
    nutrition: { findMany: vi.fn(async () => db.days) },
    intervalsNutritionExport: {
      findMany: vi.fn(async ({ where }: any) =>
        [...db.exports.values()].filter((row) => row.athleteId === where.athleteId)
      ),
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const key = where.userId_date.date.toISOString()
        const existing = db.exports.get(key)
        db.exports.set(key, existing ? { ...existing, ...update } : create)
      })
    }
  }
}))
vi.mock('../../../../../server/utils/date', async (original) => ({
  ...(await original<any>()),
  getUserTimezone: vi.fn(async () => 'Europe/Budapest'),
  getUserLocalDate: () => new Date('2026-12-24T00:00:00Z')
}))
const fetchWellness = vi.hoisted(() => vi.fn())
const put = vi.hoisted(() => vi.fn())
vi.mock('../../../../../server/utils/intervals', () => ({
  fetchIntervalsWellness: fetchWellness,
  updateIntervalsWellness: put
}))

const DATE = '2026-12-23'
const applyPut = async (_integration: any, date: string, values: any) => {
  remote.puts.push([date, values])
  const day = { ...(remote.days[date] || { id: date }), ...values }
  for (const key of Object.keys(values)) if (values[key] === -1) day[key] = null
  remote.days[date] = day
  return day
}
const log = (calories: number, carbs = 0, protein = 0, fat = 0) => {
  db.days = [{ date: new Date(DATE), calories, carbs, protein, fat }]
}

describe('exportNutritionToIntervals (CW-1188)', () => {
  beforeEach(() => {
    db.integrations = [{ id: 'integration-1', userId: 'user-1', externalUserId: 'i1' }]
    db.days = []
    db.exports.clear()
    remote.days = {}
    remote.puts = []
    put.mockReset().mockImplementation(applyPut)
    fetchWellness.mockReset().mockImplementation(async () => Object.values(remote.days))
  })

  it('sends the logged totals once, then only what changed', async () => {
    log(2100, 250.04, 120, 70)
    expect(await exportNutritionToIntervals()).toEqual({ athletes: 1, days: 1, failed: 0 })
    await exportNutritionToIntervals()
    expect(remote.puts).toEqual([
      [DATE, { kcalConsumed: 2100, carbohydrates: 250, protein: 120, fatTotal: 70 }]
    ])
    expect(fetchWellness).toHaveBeenCalledTimes(1)

    log(2300, 300, 120, 70)
    await exportNutritionToIntervals()
    expect(remote.puts[1]).toEqual([DATE, { kcalConsumed: 2300, carbohydrates: 300 }])
  })

  it('sends nothing for a day without logged food', async () => {
    log(0)
    await exportNutritionToIntervals()
    expect(fetchWellness).not.toHaveBeenCalled()
    expect(remote.puts).toEqual([])
  })

  it('leaves a day alone that has a value from another source', async () => {
    remote.days[DATE] = { id: DATE, kcalConsumed: 1900 }
    log(2100, 250, 120, 70)
    await exportNutritionToIntervals()
    expect(remote.puts).toEqual([])
  })

  it('leaves a day alone once another source has replaced the sent value', async () => {
    log(2100)
    await exportNutritionToIntervals()
    remote.days[DATE].kcalConsumed = 1850
    log(2300)
    await exportNutritionToIntervals()
    log(0)
    await exportNutritionToIntervals()
    expect(remote.puts).toHaveLength(1)
    expect(remote.days[DATE].kcalConsumed).toBe(1850)
  })

  it('leaves a locked day alone until it is unlocked', async () => {
    log(2100)
    await exportNutritionToIntervals()
    remote.days[DATE].locked = true
    log(2300)
    await exportNutritionToIntervals()
    expect(remote.puts).toHaveLength(1)

    remote.days[DATE].locked = false
    await exportNutritionToIntervals()
    expect(remote.puts[1]).toEqual([DATE, { kcalConsumed: 2300 }])
  })

  it('goes on once a value from another source is gone', async () => {
    log(2100, 250)
    await exportNutritionToIntervals()
    remote.days[DATE].kcalConsumed = 1850
    log(2300, 250)
    await exportNutritionToIntervals()
    remote.days[DATE].kcalConsumed = null
    log(2400, 250)
    await exportNutritionToIntervals()
    expect(remote.puts[1]).toEqual([DATE, { kcalConsumed: 2400 }])
  })

  it('clears the values it sent when the food log is emptied', async () => {
    log(2100, 250)
    await exportNutritionToIntervals()
    db.days = []
    await exportNutritionToIntervals()
    expect(remote.puts[1]).toEqual([DATE, { kcalConsumed: -1, carbohydrates: -1 }])
    await exportNutritionToIntervals()
    expect(remote.puts).toHaveLength(2)
  })

  it('does not take over an equal value from another source', async () => {
    remote.days[DATE] = { id: DATE, kcalConsumed: 2100 }
    log(2100)
    await exportNutritionToIntervals()
    log(2300)
    await exportNutritionToIntervals()
    db.days = []
    await exportNutritionToIntervals()
    expect(remote.puts).toEqual([])
  })

  it('knows a value as its own when the answer to the request was lost', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    put.mockImplementationOnce(async (...args: [any, string, any]) => {
      await applyPut(...args)
      throw new Error('timeout')
    })
    log(2100)
    expect(await exportNutritionToIntervals()).toMatchObject({ days: 0, failed: 1 })
    log(2300)
    await exportNutritionToIntervals()
    expect(remote.puts[1]).toEqual([DATE, { kcalConsumed: 2300 }])
  })

  it.each([
    ['refused', async () => {}],
    ['answered too late', applyPut]
  ])('clears a day in the next run when the first request was %s', async (_name, first) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    log(2100)
    if (_name === 'refused') await exportNutritionToIntervals()
    put.mockImplementationOnce(async (...args: [any, string, any]) => {
      await first(...args)
      throw new Error('Intervals API error: 503')
    })
    if (_name === 'refused') db.days = []
    await exportNutritionToIntervals()
    db.days = []
    await exportNutritionToIntervals()
    expect(remote.days[DATE].kcalConsumed).toBeNull()
  })

  it('does not take over a value that another source adds during the run', async () => {
    put.mockImplementationOnce(async (...args: [any, string, any]) => ({
      ...(await applyPut(...args)),
      protein: 90
    }))
    log(2100)
    await exportNutritionToIntervals()
    expect([...db.exports.values()][0].sent).toEqual({ kcalConsumed: 2100 })
  })

  it('does not take over a value that another source changes during the run', async () => {
    log(2100, 0, 120)
    await exportNutritionToIntervals()
    put.mockImplementationOnce(async (...args: [any, string, any]) => ({
      ...(await applyPut(...args)),
      protein: 90
    }))
    log(2300, 0, 120)
    await exportNutritionToIntervals()
    expect([...db.exports.values()][0].sent).toEqual({ kcalConsumed: 2300, protein: 120 })
  })

  it('sends a value again that the answer did not confirm', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    put.mockImplementationOnce(async (integration: any, date: string, values: any) =>
      applyPut(integration, date, { kcalConsumed: values.kcalConsumed })
    )
    log(2100, 250)
    expect(await exportNutritionToIntervals()).toMatchObject({ days: 0, failed: 1 })
    expect(await exportNutritionToIntervals()).toMatchObject({ days: 1, failed: 0 })
    expect(remote.puts[1]).toEqual([DATE, { carbohydrates: 250 }])
  })

  it('does not count a change that Intervals.icu answers with the old value', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    log(2100, 250)
    await exportNutritionToIntervals()
    put.mockImplementationOnce(async (_integration: any, date: string) => ({
      ...remote.days[date]
    }))
    log(2300, 250)

    expect(await exportNutritionToIntervals()).toMatchObject({ days: 0, failed: 1 })
    expect(await exportNutritionToIntervals()).toMatchObject({ days: 1, failed: 0 })
    expect(remote.days[DATE].kcalConsumed).toBe(2300)
  })

  it('takes grams stored with less precision than sent as taken over', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    log(2100, 230)
    await exportNutritionToIntervals()
    put.mockImplementationOnce(async (_integration: any, date: string) => ({
      ...remote.days[date]
    }))
    log(2100, 230.4)

    expect(await exportNutritionToIntervals()).toMatchObject({ days: 1, failed: 0 })
  })

  it('sends the other days when Intervals.icu refuses one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    log(2100)
    db.days.push({ ...db.days[0], date: new Date('2026-12-24') })
    put.mockRejectedValueOnce(new Error('Intervals API error: 422'))
    expect(await exportNutritionToIntervals()).toEqual({ athletes: 1, days: 1, failed: 1 })
  })

  it('starts over after a change to another Intervals.icu account', async () => {
    log(2100)
    await exportNutritionToIntervals()
    remote.days = {}
    db.integrations[0].externalUserId = 'i2'
    await exportNutritionToIntervals()
    expect(remote.puts).toHaveLength(2)
  })

  it('tries a failed athlete again and still handles the others', async () => {
    log(2100)
    db.integrations.push({ id: 'integration-2', userId: 'user-2' })
    fetchWellness.mockRejectedValueOnce(new Error('Intervals API error: 500'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await exportNutritionToIntervals()).toMatchObject({ athletes: 2, days: 1, failed: 1 })
  })
})
