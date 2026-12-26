import { logger } from '@trigger.dev/sdk/v3'
import { recalculateStressAfterDate } from '../../server/utils/calculate-workout-stress'

type Session = { date: Date; tss: number | null }

/** Track committed workouts, including the original day when a session moves. */
export function strengthImportLoads(userId: string) {
  let earliest: Date | undefined
  return {
    record(previous: Session | null, saved: Session & { ctl: number | null; atl: number | null }) {
      if (
        previous &&
        saved.ctl != null &&
        saved.atl != null &&
        previous.tss === saved.tss &&
        previous.date.getTime() === saved.date.getTime()
      ) {
        return
      }
      const from = previous && previous.date < saved.date ? previous.date : saved.date
      if (!earliest || from < earliest) earliest = from
    },
    async refresh() {
      if (!earliest) return
      try {
        await recalculateStressAfterDate(userId, earliest)
      } catch (error) {
        logger.warn('Could not recalculate training load after strength import', {
          userId,
          earliest,
          error
        })
      }
    }
  }
}
