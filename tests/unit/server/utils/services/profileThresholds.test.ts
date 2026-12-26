import { describe, expect, it, vi } from 'vitest'

import {
  assertPossibleSportSettings,
  profileUpdateService
} from '../../../../../server/utils/services/profileUpdateService'

const findUser = vi.hoisted(() => vi.fn())
const getDefault = vi.hoisted(() => vi.fn())
vi.mock('../../../../../server/utils/db', () => ({ prisma: { user: { findUnique: findUser } } }))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getDefault }
}))
vi.mock('../../../../../server/utils/athleteMetricsService', () => ({
  athleteMetricsService: { updateMetrics: vi.fn() }
}))
vi.mock('../../../../../server/utils/services/bodyMeasurementService', () => ({
  bodyMeasurementService: {}
}))

const run = { id: 'run', types: ['Run'], lthr: 170, maxHr: 190, thresholdPace: 4 }
const swim = { id: 'swim', types: ['Swim'], thresholdPace: 1.2 }
const save = (setting: any, stored: any[] = [run, swim]) =>
  assertPossibleSportSettings([setting], stored)

describe('thresholds of a sport profile', () => {
  it.each([
    // 530:00 per mile
    ['a pace nobody walks', { id: 'run', thresholdPace: 1609.344 / (530 * 60) }, /threshold pace/],
    ['a running pace for a swim', { id: 'swim', thresholdPace: 4 }, /threshold pace/],
    ['a negative pace', { id: 'run', thresholdPace: -4 }, /threshold pace/],
    ['a new profile', { types: ['Run'], thresholdPace: 12 }, /threshold pace/],
    ['a threshold above the stored maximum', { id: 'run', lthr: 195 }, /not be higher/],
    ['a maximum of 400', { id: 'run', maxHr: 400 }, /between 60 and 250/]
  ])('refuses %s', (_name, setting, message) => {
    expect(() => save(setting)).toThrow(message)
  })

  it.each([
    ['a possible pace', { id: 'run', thresholdPace: 4.2 }],
    ['a cleared pace', { id: 'run', thresholdPace: null }],
    ['a cycling speed', { types: ['Ride'], thresholdPace: 11 }]
  ])('accepts %s', (_name, setting) => {
    expect(() => save(setting)).not.toThrow()
  })

  it('lets the values of the Default sport profile pass with other changes', async () => {
    findUser.mockResolvedValue({ ftp: null })
    getDefault.mockResolvedValue({ ftp: 720, maxHr: 190, lthr: 170 })

    const update = profileUpdateService.updateProfile('u1', { ftp: 720, maxHr: 190, restingHr: 50 })
    await expect(update).resolves.toBeUndefined()
    await expect(profileUpdateService.updateProfile('u1', { ftp: 730 })).rejects.toThrow('FTP')
  })

  it('compares the threshold with the maximum that is shown', async () => {
    findUser.mockResolvedValue({ maxHr: 175, lthr: 160, ftp: 710 })
    getDefault.mockResolvedValue({ maxHr: 195, lthr: null })
    const save = (update: any) => profileUpdateService.updateProfile('u1', update)

    await expect(save({ lthr: 180 })).resolves.toBeUndefined()
    await expect(save({ lthr: 196 })).rejects.toThrow('not be higher')
    // Without a threshold in the profile, the one of the user is shown
    await expect(save({ maxHr: 150 })).rejects.toThrow('not be higher')
    await expect(save({ ftp: 710 })).resolves.toBeUndefined()

    getDefault.mockResolvedValue({ maxHr: 170, lthr: 180 })
    await expect(save({ maxHr: 170, lthr: 180, restingHr: 50 })).resolves.toBeUndefined()
  })

  it('leaves odd stored values alone', () => {
    const odd = { ...run, thresholdPace: 40, lthr: 200 }
    expect(() => save({ ...odd, name: 'Run' }, [odd])).not.toThrow()
    expect(() => save({ id: 'run', name: 'Run' }, [odd])).not.toThrow()
  })
})
