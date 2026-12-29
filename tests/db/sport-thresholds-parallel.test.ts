import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { sportSettingsRepository } from '../../server/utils/repositories/sportSettingsRepository'
import {
  ProfileInputError,
  profileUpdateService
} from '../../server/utils/services/profileUpdateService'
import { calculateProfileHrZones } from '../../server/utils/zones'

const userId = 'parallel-thresholds'
const clear = () => prisma.user.deleteMany({ where: { id: userId } })
beforeEach(async () => {
  await clear()
  await prisma.user.create({
    data: { id: userId, email: 'thresholds@example.test', lthr: 160, maxHr: 190 }
  })
})
afterEach(clear)

it.each([175, 165])(
  'checks a threshold of 170 and a maximum of %i against each other',
  async (maxHr) => {
    const { id } = await sportSettingsRepository.getDefault(userId)
    const save = (change: object) =>
      profileUpdateService.updateSportSettings(userId, [{ id, ...change }])
    let saves!: Promise<PromiseSettledResult<unknown>[]>
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "SportSettings" WHERE id = ${id} FOR UPDATE`
      saves = Promise.allSettled([save({ lthr: 170 }), save({ maxHr })])
      await vi.waitFor(
        async () => {
          const waiting = await prisma.$queryRaw<unknown[]>`
        SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`
          expect(waiting).toHaveLength(2)
        },
        { timeout: 3000 }
      )
    })

    const results = await saves
    const profile = await prisma.sportSettings.findUniqueOrThrow({ where: { id } })
    if (maxHr < 170) {
      expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
      expect(results.find((r) => r.status === 'rejected')?.reason).toBeInstanceOf(ProfileInputError)
      expect(profile.lthr).toBeLessThanOrEqual(profile.maxHr!)
    } else {
      expect(results.every((r) => r.status === 'fulfilled')).toBe(true)
      expect(profile).toMatchObject({ lthr: 170, maxHr })
    }
    expect(profile.hrZones).toEqual(calculateProfileHrZones(profile.lthr, profile.maxHr))
    expect(await prisma.user.findUniqueOrThrow({ where: { id: userId } })).toMatchObject({
      lthr: profile.lthr,
      maxHr: profile.maxHr
    })
  }
)
