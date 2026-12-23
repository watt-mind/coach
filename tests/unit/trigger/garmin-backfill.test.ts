import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import * as garmin from '../../../server/utils/garmin'
import { GARMIN_HISTORY_NOT_SHARED_MESSAGE } from '../../../server/utils/services/garminService'
import { garminBackfillTask } from '../../../trigger/garmin-backfill'

/** CW-1051: a user who did not grant historical data export must not cause retries. */

const { findUnique, update } = vi.hoisted(() => ({ findUnique: vi.fn(), update: vi.fn() }))

vi.mock('../../../server/utils/db', () => ({
  prisma: { integration: { findUnique, update } }
}))

vi.mock('@trigger.dev/sdk/v3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@trigger.dev/sdk/v3')>()),
  task: vi.fn((config) => config),
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))

const permissionError = new Error(
  'Garmin Backfill API error (412): required HISTORICAL_DATA_EXPORT'
)
const registrationError = new Error(
  'Garmin Backfill API error (403): User not registered with consumer'
)

const run = () => (garminBackfillTask as any).run({ userId: 'user-1', delaySeconds: 0 })

beforeEach(() => {
  findUnique.mockResolvedValue({ id: 'int-1', userId: 'user-1', provider: 'garmin' })
  update.mockReset().mockResolvedValue({})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('garmin-backfill task', () => {
  it('completes and explains when historical data was not shared', async () => {
    vi.spyOn(garmin, 'requestGarminBackfill').mockRejectedValue(permissionError)

    await expect(run()).resolves.toMatchObject({
      success: false,
      status: 'history-not-shared',
      requested: []
    })
    expect(update).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'int-1' },
      data: { errorMessage: GARMIN_HISTORY_NOT_SHARED_MESSAGE }
    })
  })

  it('throws when only some rejections are about the permission', async () => {
    vi.spyOn(garmin, 'requestGarminBackfill').mockImplementation(async (_integration, type) => {
      throw type === 'hrv' ? registrationError : permissionError
    })

    await expect(run()).rejects.toThrow('all 6 backfill requests were rejected')
    expect(update).not.toHaveBeenCalled()
  })

  it('still throws on the 403 registration race', async () => {
    vi.spyOn(garmin, 'requestGarminBackfill').mockRejectedValue(registrationError)

    await expect(run()).rejects.toThrow('User not registered with consumer')
    expect(update).not.toHaveBeenCalled()
  })
})
