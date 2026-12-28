import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { prisma } from '../../server/utils/db'
import { findFirstLoadDay } from '../../server/utils/analytics/pmc-series'

const userId = 'first-load-day-user'
const clear = () => prisma.user.deleteMany({ where: { id: userId } })
const addWorkouts = (...dates: string[]) =>
  prisma.workout.createMany({
    data: dates.map((date) => ({
      userId,
      externalId: date,
      source: 'fit_file',
      date: new Date(date),
      title: 'Ride',
      type: 'Ride',
      durationSec: 3600
    }))
  })
const firstDay = async (timezone = 'Pacific/Auckland') =>
  (await findFirstLoadDay(userId, timezone))?.toISOString() ?? null

describe('first day of the fitness chart (CW-1458)', () => {
  beforeEach(async () => {
    await clear()
    await prisma.user.create({ data: { id: userId, email: 'first-load-day@example.test' } })
  })
  afterAll(async () => {
    await clear()
    await prisma.$disconnect()
  })

  it('is unknown without records', async () => {
    expect(await firstDay()).toBeNull()
  })

  it('is the local day of the first workout, or an earlier day with stored fitness', async () => {
    await addWorkouts('2009-05-03T20:00:00Z', '2016-05-03T20:00:00Z')
    expect(await firstDay()).toBe('2009-05-04T00:00:00.000Z')

    await prisma.wellness.create({ data: { userId, date: new Date('2008-02-01'), ctl: 40 } })
    expect(await firstDay()).toBe('2008-02-01T00:00:00.000Z')
  })

  it('compares calendar days, not the stored times', async () => {
    await addWorkouts('2010-01-02T03:00:00Z')
    await prisma.wellness.create({ data: { userId, date: new Date('2010-01-02'), ctl: 40 } })
    expect(await firstDay('America/Los_Angeles')).toBe('2010-01-01T00:00:00.000Z')
  })

  it('keeps what is exactly ten years older, whatever the leap days', async () => {
    await addWorkouts('2012-03-01T08:00:00Z', '2022-03-01T08:00:00Z')
    expect(await firstDay('UTC')).toBe('2012-03-01T00:00:00.000Z')
    await addWorkouts('2002-02-28T08:00:00Z')
    expect(await firstDay('UTC')).toBe('2012-03-01T00:00:00.000Z')
  })

  it('leaves out workouts with the date of a device without a clock', async () => {
    await addWorkouts('1970-01-01T00:10:00Z', '1970-01-02T00:10:00Z', '1989-12-31T00:00:00Z')
    await addWorkouts('2012-05-03T08:00:00Z', '2020-05-03T08:00:00Z', '2090-01-01T08:00:00Z')
    expect(await firstDay()).toBe('2012-05-03T00:00:00.000Z')
  })
})
