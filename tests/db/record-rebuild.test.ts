import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { workoutRepository } from '../../server/utils/repositories/workoutRepository'
import { pbDetectionService } from '../../server/utils/services/pbDetectionService'

vi.mock('../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))

const userId = 'record-rebuild-user'
const backfilledAt = new Date('2026-01-01T00:00:00Z')
const date = new Date('2025-11-20T08:00:00Z')
const clear = () => prisma.user.deleteMany({ where: { id: userId } })
const marker = async () =>
  (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).personalBestsBackfilledAt

describe('records to work out again after a deletion', () => {
  beforeEach(async () => {
    await clear()
    await prisma.user.create({
      data: {
        id: userId,
        email: 'record-rebuild@example.test',
        personalBestsBackfilledAt: backfilledAt
      }
    })
    await prisma.workout.create({
      data: {
        id: 'climb',
        userId,
        source: 'manual',
        externalId: 'climb',
        type: 'Ride',
        title: 'climb',
        date,
        durationSec: 3600,
        elevationGain: 900
      }
    })
    await prisma.personalBest.create({
      data: {
        ...{ userId, workoutId: 'climb', value: 900, date, unit: 'm' },
        ...{ type: 'ELEVATION_GAIN', category: 'CYCLE' }
      }
    })
  })
  afterAll(async () => {
    await clear()
    await prisma.$disconnect()
  })

  it('leaves them to the next profile read when the process stops before the rebuild', async () => {
    const rebuild = vi.spyOn(pbDetectionService, 'rebuildPBs').mockRejectedValue(new Error('stop'))
    await expect(workoutRepository.delete('climb', userId)).rejects.toThrow('stop')
    rebuild.mockRestore()
    expect(await marker()).toBeNull()
  })

  it('needs no backfill once they are worked out', async () => {
    await workoutRepository.delete('climb', userId)
    expect(await marker()).toEqual(backfilledAt)
  })

  it('stays due while the rebuild of a later removal is missing', async () => {
    const clearMarker = () =>
      prisma.$transaction((tx) => pbDetectionService.clearBackfillMarker(userId, tx))
    const first = await clearMarker()
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(await clearMarker()).toBeUndefined()

    // A job gets its payload as text
    await pbDetectionService.restoreBackfillMarker(userId, JSON.parse(JSON.stringify(first)))
    expect(await marker()).toBeNull()
  })

  it.each([
    ['another sport', { type: 'Run' }],
    ['less climbing', { elevationGain: 300 }]
  ])('refuses an effort that the workout lost by an edit to %s', async (_case, data) => {
    await prisma.personalBest.deleteMany({ where: { userId } })
    await prisma.workout.update({ where: { id: 'climb' }, data })
    const onRefused = vi.fn()
    const candidate = {
      ...{ type: 'ELEVATION_GAIN', category: 'CYCLE' as const, value: 900, unit: 'm' },
      label: 'Max Elevation Gain'
    }
    const store = () =>
      pbDetectionService.processCandidate(
        ...([userId, 'climb', new Date(0), candidate, undefined, false, onRefused] as const)
      )
    await store()
    expect(onRefused).toHaveBeenCalledOnce()
    expect(await prisma.personalBest.count({ where: { userId } })).toBe(0)

    await prisma.workout.update({
      where: { id: 'climb' },
      data: { type: 'Ride', elevationGain: 900 }
    })
    await store()
    // The date is the one that the workout has now
    expect(await prisma.personalBest.findFirst({ where: { userId } })).toMatchObject({ date })
  })
})
