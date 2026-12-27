import {
  inBaselineWindow,
  minimumBaselineReadings,
  recoveryStatus,
  usualRange
} from '~/utils/recovery-baseline'
import { withSleepHours } from '~/utils/wellness'

interface RecoveryReadingOptions {
  /** Every loaded record, at least as far back as the baseline window. */
  wellness: any[]
  baselineDays: number
  deviations: number
}

/** The latest recovery reading against what is usual for this athlete. */
export function useRecoveryReading(options: () => RecoveryReadingOptions) {
  const { getUserLocalDate } = useFormat()

  const records = computed(() =>
    options()
      .wellness.map(withSleepHours)
      .filter((w) => w.hrv || w.restingHr || w.sleepHours)
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
  )
  // The last day with a heart reading; sleep alone does not say how recovered you are.
  const latest = computed(
    () => records.value.findLast((w) => w.hrv || w.restingHr) ?? records.value.at(-1) ?? null
  )
  const isFromToday = computed(
    () =>
      latest.value !== null &&
      new Date(latest.value.date).toISOString().slice(0, 10) ===
        getUserLocalDate().toISOString().slice(0, 10)
  )

  function lastReadings(key: 'hrv' | 'restingHr'): number[] {
    if (!latest.value) return []
    // The window ends on the day of the reading, as in the chart
    return inBaselineWindow(records.value, new Date(latest.value.date), options().baselineDays)
      .filter((w) => w[key] && w.date <= latest.value.date)
      .map((w) => w[key])
  }

  const hrv = computed(() => (latest.value?.hrv ? Math.round(latest.value.hrv) : null))
  const hrvWindow = computed(() => lastReadings('hrv'))
  const usual = computed(() =>
    hrv.value && hrvWindow.value.length >= minimumBaselineReadings(options().baselineDays)
      ? usualRange(hrvWindow.value, options().deviations)
      : null
  )
  const usualRhr = computed(() => {
    const values = lastReadings('restingHr')
    return values.length >= minimumBaselineReadings(options().baselineDays)
      ? Math.round(usualRange(values).mean)
      : null
  })

  // A reading of an earlier day says nothing about today, so it is shown but not judged.
  const status = computed(() =>
    isFromToday.value && usual.value ? recoveryStatus(latest.value.hrv, usual.value) : null
  )
  const statusColor = computed(() => {
    if (status.value === 'Optimal') return 'success'
    return status.value === 'Strained' ? 'error' : 'neutral'
  })

  return { latest, isFromToday, hrv, hrvWindow, usual, usualRhr, status, statusColor }
}
