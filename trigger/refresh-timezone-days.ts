import './init'
import { task } from '@trigger.dev/sdk/v3'
import { refreshDaysMovedByTimezone } from '../server/utils/nutrition/timezone-change'

/** Up to 90 days with some 25 queries each: too long for the request that saves the profile. */
export const refreshTimezoneDaysTask = task({
  id: 'refresh-timezone-days',
  maxDuration: 300,
  run: async (payload: { userId: string; oldTimezone: string; newTimezone: string }) => {
    await refreshDaysMovedByTimezone(payload.userId, payload.oldTimezone, payload.newTimezone)
    return { success: true }
  }
})
