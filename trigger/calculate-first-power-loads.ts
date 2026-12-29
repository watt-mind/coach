import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import {
  calculateFirstPowerLoads,
  type FirstPowerLoadsPayload
} from '../server/utils/first-power-loads'

/** Runs after a sport got its first threshold power, see scheduleFirstPowerLoads. */
export const calculateFirstPowerLoadsTask = task({
  id: 'calculate-first-power-loads',
  maxDuration: 900,
  retry: {
    maxAttempts: 4,
    factor: 5,
    minTimeoutInMs: 60_000,
    maxTimeoutInMs: 1_800_000,
    randomize: true
  },
  run: async (payload: FirstPowerLoadsPayload) => {
    const { changedCount } = await calculateFirstPowerLoads(payload)
    logger.log('Calculated loads from power', { userId: payload.userId, changedCount })
    return { success: true, changedCount }
  }
})
