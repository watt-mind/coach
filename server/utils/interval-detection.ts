import { calculatePowerZones, calculateHrZones, identifyZone, type Zone } from './zones'
import { paceToMps } from '../../shared/pace-units'
import {
  MIN_PAUSE_GAP_SEC,
  averageByTime,
  estimatePauseGapSeconds,
  hasUsableClock,
  sampleCadenceSeconds,
  sampleClock,
  sampleCoverageSeconds
} from '../../shared/sample-clock'
import { listExecutablePlannedSteps } from '../../shared/planned-step-traversal'
import {
  powerForBestEfforts,
  replaceImplausibleHeartRate,
  WHOLE_NUMBER_OFFSET
} from './stream-plausibility'

/**
 * Utility for detecting intervals and peak efforts in workout stream data
 */

export interface Interval {
  start_index: number
  end_index: number
  start_time: number
  end_time: number
  duration: number
  /** `duration` without the pauses in the recording, when it has any. The averages cover this time. */
  moving_duration?: number
  avg_power?: number
  avg_heartrate?: number
  avg_pace?: number
  avg_cadence?: number
  cadence_start?: number
  cadence_end?: number
  max_power?: number
  max_heartrate?: number
  type: 'WORK' | 'RECOVERY' | 'WARMUP' | 'COOLDOWN' | 'STEADY'
  intensity_zone?: number // 1-7 for cycling power zones, 1-5 for HR/Pace
  label?: string
  match_score?: number // 0-1 score indicating how well it matches a planned step
  planned_step_id?: string
  classification_confidence?: number
  detection_confidence?: number
  ambiguity_note?: string
}

export interface PlannedStepTarget {
  value?: number
  range?: { start: number; end: number }
  units?: string
}

export interface PlannedStep {
  name?: string
  durationSeconds?: number
  duration?: number
  type?: string
  power?: PlannedStepTarget
  heartRate?: PlannedStepTarget
  pace?: PlannedStepTarget
  cadence?: number
  ramp?: boolean
}

export interface PeakEffort {
  duration: number
  duration_label: string
  start_time: number
  end_time: number
  value: number
  metric: 'power' | 'heartrate' | 'pace'
}

export interface ProviderIntervalSummary {
  type?: string | null
  /** Provider intensity as a percentage of threshold (Intervals.icu `intensity`) */
  intensity?: number | null
  avgPower?: number | null
  avgSpeed?: number | null
}

/**
 * Last sample of an Intervals.icu lap. Their `end_index` is exclusive (see
 * "Server side data model for scripts" on the Intervals.icu forum), ours is not.
 */
export function toInclusiveProviderEndIndex<T>(startIndex: unknown, endIndex: T): T | number {
  if (typeof startIndex !== 'number' || typeof endIndex !== 'number') return endIndex
  return Math.max(startIndex, endIndex - 1)
}

export const PROVIDER_RECOVERY_TOKENS = [
  'rest',
  'recover',
  'recuper',
  'warm',
  'cool',
  'calentamiento',
  'enfriamiento',
  'descanso'
]

/**
 * Providers label synced laps inconsistently. Intervals.icu in particular marks
 * nearly every lap `WORK` — warmups, recovery jogs and cooldowns included — so
 * trusting the string verbatim makes a 4x4min threshold session look like ten
 * work reps of wildly different intensity.
 *
 * Re-derive the type from the intensity profile of the session itself: a lap
 * well below the session's own work band is recovery, and a low-intensity lap
 * at either end is a warmup/cooldown. Explicit recovery-ish labels are always
 * honoured — this only ever demotes a generic WORK lap, never promotes one.
 *
 * Set `speedShowsEffort` only for sports where faster laps are harder ones (see
 * `speedShowsEffort` in `workout-analysis-facts.ts`). On a ride the climbs are slow
 * and the descents fast, so its speeds would turn the efforts into recoveries.
 */
export function resolveProviderIntervalTypes(
  intervals: ProviderIntervalSummary[],
  { speedShowsEffort = false }: { speedShowsEffort?: boolean } = {}
): string[] {
  const originalTypes = intervals.map((interval) => String(interval?.type || 'WORK'))
  if (intervals.length < 3) return originalTypes

  const isExplicitRecovery = originalTypes.map((type) => {
    const lower = type.toLowerCase()
    return PROVIDER_RECOVERY_TOKENS.some((token) => lower.includes(token))
  })

  // Prefer the provider's own intensity (% of threshold); fall back to raw
  // power, then speed where that shows effort. Units do not matter — every comparison is a ratio
  // against the other laps of the same workout. Providers send null or 0 for a
  // metric they could not compute, so only laps with a real value count.
  const metrics = ['intensity', 'avgPower', ...(speedShowsEffort ? ['avgSpeed'] : [])] as Array<
    'intensity' | 'avgPower' | 'avgSpeed'
  >
  const levels = metrics
    .map((metric) =>
      intervals.map((interval) => {
        const value = Number(interval?.[metric])
        return Number.isFinite(value) && value > 0 ? value : null
      })
    )
    .find((candidate) => candidate.filter((level) => level !== null).length >= 3)
  if (!levels) return originalTypes

  const known = levels.filter((level): level is number => level !== null)

  // Work band = median of the top third of laps, so a single short spike does
  // not define "hard" for the whole session.
  const sorted = [...known].sort((a, b) => b - a)
  const topCount = Math.max(1, Math.round(sorted.length / 3))
  const top = sorted.slice(0, topCount)
  const workBand = top[Math.floor(top.length / 2)]!
  if (!(workBand > 0)) return originalTypes

  const RECOVERY_RATIO = 0.75
  const EDGE_RATIO = 0.85

  const demoted = levels.map((level, index) => {
    if (level === null || isExplicitRecovery[index]) return false
    const ratio = level / workBand
    if (ratio < RECOVERY_RATIO) return true
    // A first/last lap that sits clearly below the work band is a warmup or
    // cooldown even when it is not deep in recovery territory.
    const isEdge = index === 0 || index === intervals.length - 1
    return isEdge && ratio < EDGE_RATIO
  })

  const resolved = originalTypes.map((type, index) => (demoted[index] ? 'RECOVERY' : type))

  // Name the outermost demoted lap at each end for what it is. Trailing stubs
  // the provider already flagged as recovery are skipped over, and only the
  // first demoted lap reached is renamed — anything further in is a genuine
  // between-reps recovery, not part of the warmup/cooldown.
  const isRecoveryish = (index: number) => isExplicitRecovery[index] || demoted[index]
  for (let index = 0; index < resolved.length && isRecoveryish(index); index++) {
    if (demoted[index]) {
      resolved[index] = 'WARMUP'
      break
    }
  }
  for (let index = resolved.length - 1; index >= 0 && isRecoveryish(index); index--) {
    if (demoted[index]) {
      resolved[index] = 'COOLDOWN'
      break
    }
  }

  return resolved
}

/**
 * Fraction of max HR that marks the bottom of "work" for interval detection.
 * ~70% of max HR is the upper Z2 / lower Z3 border — an easy jog sits below it,
 * a tempo or threshold effort clearly above it.
 */
export const HR_WORK_BAR_FRACTION_OF_MAX_HR = 0.7

/**
 * Fraction of LTHR that marks the same bar. LTHR sits at roughly 85% of max HR,
 * so 0.82 * LTHR lands on the same bpm as 0.7 * maxHR for a typical athlete.
 */
export const HR_WORK_BAR_FRACTION_OF_LTHR = 0.82

/**
 * Fraction of threshold pace (velocity, m/s) that marks the bottom of "work".
 *
 * ~80% of threshold velocity is the easy/steady boundary for running: recovery
 * jogs in real interval sessions sit at 60-75% of threshold pace, while any
 * deliberate rep - steady, tempo, threshold or faster - sits at 85%+. The bar
 * used to be 0.65, which put a 4.0 m/s athlete's work bar at 2.6 m/s and made
 * every recovery jog above ~65% read as work, welding reps and recoveries into
 * one block (CW-401).
 */
export const PACE_WORK_BAR_FRACTION_OF_THRESHOLD = 0.8

/**
 * Resolve the FINAL heart-rate work bar (in bpm) to hand to `detectIntervals`.
 *
 * `detectIntervals` deliberately applies no further multiplier to an HR
 * threshold (see the contract note on that function), so this is the one place
 * the physiological scaling happens. Callers should source `lthr`/`maxHr` from
 * the athlete's PROFILE (sportSettings, falling back to the user record).
 *
 * `sessionMaxHr` is an explicit last-resort fallback only: it is the max HR of
 * the single workout being analysed, so a threshold derived from it is
 * self-referential and drifts workout to workout. Pass it so a profile-less
 * athlete still gets some segmentation, never as the preferred input.
 */
export function resolveHrWorkThreshold(refs: {
  lthr?: number | null
  maxHr?: number | null
  sessionMaxHr?: number | null
}): number | undefined {
  const lthr = Number(refs.lthr || 0)
  if (lthr > 0) return lthr * HR_WORK_BAR_FRACTION_OF_LTHR

  const maxHr = Number(refs.maxHr || 0)
  if (maxHr > 0) return maxHr * HR_WORK_BAR_FRACTION_OF_MAX_HR

  const sessionMaxHr = Number(refs.sessionMaxHr || 0)
  if (sessionMaxHr > 0) return sessionMaxHr * HR_WORK_BAR_FRACTION_OF_MAX_HR

  return undefined
}

/**
 * The athlete's PROFILE heart-rate references, used to build HR training zones.
 *
 * Deliberately separate from the `threshold` argument. For `heartrate` that
 * argument is the final work BAR in bpm (`resolveHrWorkThreshold`: 0.82 * LTHR
 * or 0.7 * max HR), which is a segmentation bar, not a zone reference —
 * `calculateHrZones` wants LTHR/max HR themselves. The bar cannot be turned
 * back into them either: it carries no record of which of the two fractions
 * produced it, so dividing by one of them would silently invent the other
 * athlete's physiology (CW-400).
 *
 * Optional throughout: with neither value the HR zone stays `undefined` rather
 * than being guessed off the work bar.
 */
export interface HrZoneRefs {
  lthr?: number | null
  maxHr?: number | null
}

/** False for a stream of zeros, which a sensor that is not connected can leave behind. */
export function hasReadings(values: number[] | null | undefined): boolean {
  return Boolean(values?.some((value) => value > WHOLE_NUMBER_OFFSET))
}

/**
 * Detect intervals in a workout based on power or heart rate data
 * Uses a moving average and threshold-based approach
 *
 * THRESHOLD CONTRACT (do not add a second discount on top of a scaled value):
 * - `power`:     `threshold` is the athlete's FTP. The work bar is derived here
 *                as 70% of FTP (the Z2/Z3 border).
 * - `pace`:      `threshold` is a reference VELOCITY in m/s — the athlete's
 *                threshold pace (omit it and the stream's own median is used
 *                instead). The work bar is derived here as
 *                `PACE_WORK_BAR_FRACTION_OF_THRESHOLD` (80%) of it, the
 *                easy/steady boundary. Do not pre-scale it in the caller: pace
 *                stays on the "caller passes the reference, engine scales it"
 *                side of this contract, unlike heartrate.
 * - `heartrate`: `threshold` is ALREADY THE FINAL WORK BAR in bpm — build it
 *                with `resolveHrWorkThreshold()` from profile LTHR/max HR. No
 *                multiplier is applied here. Callers used to pass `maxHr * 0.7`
 *                into a function that multiplied by 0.65 again, putting the work
 *                bar at ~46% of max HR: every sample read as work and the merge
 *                pass welded whole sessions into one interval (CW-383).
 *
 * `hrRefs` is the separate, optional channel for the athlete's profile LTHR/max
 * HR. It exists only so HR intervals can be assigned an `intensity_zone`, and is
 * never used for segmentation — see `HrZoneRefs`.
 *
 * SEGMENT BOUNDARY CONVENTION (`start_index` / `end_index`):
 * - **Fully inclusive.** A block occupying samples N..M is returned as
 *   `start_index: N, end_index: M`. Both endpoints belong to the segment, which
 *   is why every consumer slices it as `stream.slice(start_index, end_index + 1)`
 *   (`createIntervalObj`, `computeSegmentAverage`, `calculateStabilityMetrics`,
 *   the intervals endpoints).
 * - **Disjoint and contiguous.** Consecutive segments never share a sample:
 *   `next.start_index === prev.end_index + 1`. No sample is counted twice and
 *   none is dropped.
 * - Intervals.icu laps do NOT use it: `icu_intervals[].end_index` is the first
 *   sample after the lap. Convert it with `toInclusiveProviderEndIndex` where laps
 *   are read, because everything downstream expects the convention above.
 * - `start_time`/`end_time` are the timestamps of those two samples and
 *   `duration` is the elapsed span between them. At 1 Hz a K-sample block is
 *   therefore `K - 1` seconds long — the same arithmetic the whole-session
 *   STEADY block has always reported.
 *
 * Neither path honoured this before CW-426, and they were broken differently:
 * the candidate/merge pass below ended each segment on the FIRST sample of the
 * next block (so adjacent segments overlapped by one sample), while
 * `detectIntervalsFromPlannedSteps` shifted every segment one sample later at
 * both ends. Either way a work rep carried one out-of-band sample, which is the
 * single worst input to a coefficient of variation computed inside that rep.
 */
export function detectIntervals(
  times: number[],
  values: number[],
  metricType: 'power' | 'heartrate' | 'pace',
  threshold?: number, // FTP, reference pace, or the final HR work bar in bpm
  plannedSteps?: PlannedStep[],
  smoothedValues?: number[],
  cadenceValues?: number[],
  hrRefs?: HrZoneRefs
): Interval[] {
  if (!times || !values || times.length !== values.length || times.length === 0) {
    return []
  }

  // 1. Smooth the data
  // Use provided smoothedValues (e.g. rolling NP) or calculate centered SMA
  const smoothed = smoothedValues || smoothData(values, 10)

  const plannedGuided = detectPlannedAfterStart(
    times,
    values,
    metricType,
    threshold,
    plannedSteps,
    smoothed,
    cadenceValues,
    hrRefs
  )
  if (plannedGuided.length > 0) {
    return plannedGuided
  }

  // 2. Determine threshold for "Work" vs "Recovery"
  // If no manual threshold provided, estimate baseline
  const baseline = threshold || calculateBaseline(smoothed)

  // Per the threshold contract above:
  // - power: work is > 70% FTP (Zone 2/3 border)
  // - heartrate: the caller already handed us the final work bar in bpm
  //   (`resolveHrWorkThreshold`), so it is used verbatim. With no threshold at
  //   all the fallback baseline is the stream's own median HR, which is a
  //   sensible "above your typical effort = work" bar on its own.
  // - pace: work is > 80% of the reference velocity (the easy/steady boundary),
  //   so a 60-75%-of-threshold recovery jog stays recovery (CW-401).
  const workThreshold =
    metricType === 'power'
      ? baseline * 0.7
      : metricType === 'heartrate'
        ? baseline
        : baseline * PACE_WORK_BAR_FRACTION_OF_THRESHOLD

  let intervals: Interval[] = []
  let inInterval = false
  let startIndex = 0

  // Minimum duration for an interval (e.g., 30 seconds)
  const minDuration = 30

  // Minimum recovery between intervals (e.g., 15 seconds)
  // Used to merge close intervals
  const minRecovery = 15

  // First pass: Detect candidate intervals
  const candidates: { start: number; end: number }[] = []

  for (let i = 0; i < smoothed.length; i++) {
    const smoothedValue = smoothed[i]
    if (smoothedValue === undefined) continue

    const isWork = smoothedValue >= workThreshold

    if (isWork && !inInterval) {
      // Start of potential interval
      inInterval = true
      startIndex = i
    } else if (!isWork && inInterval) {
      // End of potential interval. `i` is the first sample that is NOT work, so
      // the last sample the interval owns is `i - 1` — ends are inclusive (see
      // the boundary convention above). Using `i` handed every work rep the
      // first sample of the recovery that follows it and left adjacent segments
      // overlapping on that sample (CW-426).
      inInterval = false
      const endIndex = i - 1
      const currentTime = times[endIndex]
      const startTime = times[startIndex]

      if (currentTime !== undefined && startTime !== undefined) {
        // Gate on the duration of the segment actually emitted, not on the span
        // out to the first recovery sample.
        const duration = currentTime - startTime

        if (duration >= minDuration) {
          candidates.push({ start: startIndex, end: endIndex })
        }
      }
    }
  }

  // Handle case where workout ends during an interval
  const lastTime = times[times.length - 1]
  const lastStartTime = times[startIndex]
  if (inInterval && lastTime !== undefined && lastStartTime !== undefined) {
    const duration = lastTime - lastStartTime
    if (duration >= minDuration) {
      candidates.push({ start: startIndex, end: times.length - 1 })
    }
  }

  // Second pass: Merge close intervals
  const merged: { start: number; end: number }[] = []
  if (candidates.length > 0) {
    let current = { ...candidates[0]! }

    for (let i = 1; i < candidates.length; i++) {
      const next = candidates[i]
      if (!next) continue

      const tNextStart = times[next.start]
      const tCurrentEnd = times[current.end]

      if (tNextStart !== undefined && tCurrentEnd !== undefined) {
        const gap = tNextStart - tCurrentEnd

        if (gap < minRecovery) {
          // Merge
          current.end = next.end
        } else {
          merged.push(current)
          current = { ...next }
        }
      } else {
        merged.push(current)
        current = { ...next }
      }
    }
    if (current) merged.push(current)
  }

  // A wide smoothing window supplied by the caller blurs the edges
  if (smoothedValues) {
    for (const [index, candidate] of merged.entries()) {
      const previousEnd = merged[index - 1]?.end ?? -1
      const nextStart = merged[index + 1]?.start ?? values.length
      candidate.start = refineStepEdge(values, candidate.start, previousEnd + 1, candidate.end)
      candidate.end = refineStepEdge(values, candidate.end + 1, candidate.start, nextStart - 1) - 1
    }
  }

  if (threshold && metricType !== 'heartrate') {
    addShortEffortSeries(merged, times, values, threshold, workThreshold)
  }

  // Third pass: Classify and calculate stats
  // Identify warmup (first segment before first work interval)
  // Identify cooldown (segment after last work interval)

  // Index of the first sample not yet claimed by an emitted segment. Segments
  // are inclusive and disjoint, so a filler block runs from here up to the
  // sample before the next work interval starts (CW-426).
  let nextSegmentStart = 0

  // SPECIAL CASE: If no intervals detected but the duration is long (> 15 min),
  // and average is reasonable (> 40% FTP), classify the whole thing as STEADY.
  if (merged.length === 0 && times.length > 0) {
    const totalDuration = (times[times.length - 1] || 0) - (times[0] || 0)
    const avgValue = values.reduce((a, b) => a + (b || 0), 0) / values.length
    // `baseline` here is the caller's reference, NOT the work bar: FTP for
    // power, threshold velocity for pace, the final work bar for HR (see the
    // threshold contract above). Pace kept that meaning through CW-401 — only
    // the work-bar factor moved — so "averaged at least half of threshold
    // velocity for 15+ minutes" is still the right bar for a continuous run.
    const isSteady =
      totalDuration > 900 && // 15 mins
      (metricType === 'power' ? avgValue >= baseline * 0.4 : avgValue >= baseline * 0.5)

    if (isSteady) {
      // STEADY, not WORK: a continuous ride/run is one steady block, not a rep.
      // Downstream consumers that count reps filter on `type === 'WORK'`, and
      // labelling this WORK made every endurance session look like a 1x session.
      intervals = [
        createIntervalObj(
          times,
          values,
          0,
          times.length - 1,
          'STEADY',
          threshold,
          metricType,
          cadenceValues,
          hrRefs
        )
      ]
    }
  } else {
    merged.forEach((candidate, index) => {
      // Add recovery/warmup segment before this work interval. It ends on the
      // sample BEFORE the work interval starts: `candidate.start` is the rep's
      // own first sample and belongs to the rep, not to the block feeding it.
      const fillerEnd = candidate.start - 1
      if (fillerEnd >= nextSegmentStart) {
        const type = index === 0 ? 'WARMUP' : 'RECOVERY'
        if (times[nextSegmentStart] !== undefined && times[fillerEnd] !== undefined) {
          intervals.push(
            createIntervalObj(
              times,
              values,
              nextSegmentStart,
              fillerEnd,
              type,
              threshold,
              metricType,
              cadenceValues,
              hrRefs
            )
          )
        }
      }

      // Add the work interval
      if (times[candidate.start] !== undefined && times[candidate.end] !== undefined) {
        intervals.push(
          createIntervalObj(
            times,
            values,
            candidate.start,
            candidate.end,
            'WORK',
            threshold,
            metricType,
            cadenceValues,
            hrRefs
          )
        )
      }

      nextSegmentStart = candidate.end + 1
    })

    // Add cooldown if there's data after the last interval
    if (
      nextSegmentStart <= times.length - 1 &&
      times[nextSegmentStart] !== undefined &&
      times[times.length - 1] !== undefined
    ) {
      intervals.push(
        createIntervalObj(
          times,
          values,
          nextSegmentStart,
          times.length - 1,
          'COOLDOWN',
          threshold,
          metricType,
          cadenceValues,
          hrRefs
        )
      )
    }
  }

  // 4. Guided Matching (if planned steps available)
  if (plannedSteps && plannedSteps.length > 0 && intervals.length > 0) {
    // Basic greedy matching for now: align "WORK" intervals with planned WORK steps
    const plannedWorkSteps = plannedSteps.filter((s) => s.type === 'WORK' || !s.type)
    const detectedWorkIntervals = intervals.filter((i) => i.type === 'WORK')

    // A STEADY session has no WORK interval at all, so the WORK-only pairing
    // above left it with no label and no match score even when the athlete had
    // linked a planned workout. Fall back to the unfiltered lists whenever
    // either side of the WORK pairing is empty — when both sides have WORK the
    // pairing is unchanged (CW-400).
    const canPairWork = plannedWorkSteps.length > 0 && detectedWorkIntervals.length > 0
    const stepsToMatch = canPairWork ? plannedWorkSteps : plannedSteps
    const intervalsToMatch = canPairWork ? detectedWorkIntervals : intervals

    if (stepsToMatch.length > 0 && intervalsToMatch.length > 0) {
      intervalsToMatch.forEach((interval, idx) => {
        const plannedStep = stepsToMatch[idx]
        if (plannedStep) {
          interval.label = plannedStep.name
          // Calculate match score based on duration
          const plannedDur = plannedStep.durationSeconds || plannedStep.duration || 0
          if (plannedDur > 0) {
            const ratio =
              Math.min(interval.duration, plannedDur) / Math.max(interval.duration, plannedDur)
            interval.match_score = ratio
          }
        }
      })
    }
  }

  return intervals
}

/** Length limits of the efforts that are only an interval as part of a series. */
const SHORT_EFFORT_MIN_SEC = 15
const SHORT_EFFORT_MAX_SEC = 30
/** Average of such an effort, as a fraction of threshold. */
const SHORT_EFFORT_MIN_FACTOR = 1.2
/** Efforts in a row that make a series. Races and hilly rides rarely repeat so evenly. */
const SHORT_SERIES_MIN_COUNT = 6
/** Longest time between the starts of two efforts. */
const SHORT_SERIES_MAX_PERIOD_SEC = 300
/** How much lengths and start-to-start times may differ from the median of the series. */
const SHORT_SERIES_TOLERANCE = 0.15
const SHORT_SERIES_MIN_TOLERANCE_SEC = 3
/** Up to this length the efforts cannot be a slightly short recording of 30 s reps. */
const SHORT_SERIES_CLEARLY_SHORT_SEC = 25
/** Runs above threshold shorter than this are noise. */
const EFFORT_MIN_SEC = 5
/** Slower recordings cannot show efforts this short. */
const SHORT_EFFORT_MAX_SAMPLE_SEC = 2

function medianOfNumbers(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
}

/**
 * Add evenly repeated efforts of 15 to 29 s well above threshold to the work intervals in
 * `merged` (CW-1184). They are too short for the detection above, which has to ignore
 * single surges such as a sprint away from a traffic light.
 *
 * Intervals that are already in the list never change. A series that shares its time with
 * them is left out, unless they are efforts of that same series.
 */
function addShortEffortSeries(
  merged: { start: number; end: number }[],
  times: number[],
  values: number[],
  threshold: number,
  recoveryLimit: number
) {
  const spacing = medianOfNumbers(
    times.slice(1).map((time, index) => time - (times[index] ?? time))
  )
  if (!(spacing > 0) || spacing > SHORT_EFFORT_MAX_SAMPLE_SEC) return

  const mean = (from: number, to: number) => computeSegmentAverage(values, from, to) ?? 0
  const smoothed = smoothData(values, 5)
  const isAbove = (index: number) => (values[index] ?? 0) >= threshold

  const efforts: { start: number; end: number; startTime: number; seconds: number }[] = []
  for (let index = 0; index < smoothed.length; index++) {
    if (smoothed[index]! < threshold) continue
    let start = index
    while (index + 1 < smoothed.length && smoothed[index + 1]! >= threshold) index++
    let end = index
    // The light smoothing moves the edges by a sample or two
    while (start < end && !isAbove(start)) start++
    while (end > start && !isAbove(end)) end--
    while (start > 0 && isAbove(start - 1)) start--
    while (end + 1 < values.length && isAbove(end + 1)) end++
    index = Math.max(index, end)

    const seconds = times[end]! - times[start]! + spacing
    if (seconds >= EFFORT_MIN_SEC) efforts.push({ start, end, startTime: times[start]!, seconds })
  }

  type Effort = (typeof efforts)[number]
  const isShortEffort = ({ start, end, seconds }: Effort) =>
    seconds >= SHORT_EFFORT_MIN_SEC &&
    seconds < SHORT_EFFORT_MAX_SEC &&
    mean(start, end) >= threshold * SHORT_EFFORT_MIN_FACTOR
  const isEven = (numbers: number[]) => {
    const median = medianOfNumbers(numbers)
    const tolerance = Math.max(SHORT_SERIES_MIN_TOLERANCE_SEC, median * SHORT_SERIES_TOLERANCE)
    return numbers.every((number) => Math.abs(number - median) <= tolerance)
  }
  const isSeries = (series: Effort[]) => {
    const last = series[series.length - 1]!
    const previous = series[series.length - 2]
    if (!isShortEffort(last)) return false
    if (!previous) return true
    const periods = series.slice(1).map((effort, i) => effort.startTime - series[i]!.startTime)
    return (
      periods[periods.length - 1]! <= SHORT_SERIES_MAX_PERIOD_SEC &&
      mean(previous.end + 1, last.start - 1) < recoveryLimit &&
      isEven(periods) &&
      isEven(series.map((effort) => effort.seconds))
    )
  }

  const found: { start: number; end: number }[] = []
  const addSeries = (series: Effort[]) => {
    if (series.length < SHORT_SERIES_MIN_COUNT) return
    const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }) =>
      a.start <= b.end && b.start <= a.end
    const span = { start: series[0]!.start, end: series[series.length - 1]!.end }
    const known = merged.filter((interval) => overlaps(interval, span))
    const isClearlyShort =
      medianOfNumbers(series.map((effort) => effort.seconds)) <= SHORT_SERIES_CLEARLY_SHORT_SEC
    const areOwnEfforts = known.every(
      (interval) => series.filter((effort) => overlaps(interval, effort)).length === 1
    )
    if (known.length > 0 && !(isClearlyShort && areOwnEfforts)) return
    for (const effort of series) {
      if (known.some((interval) => overlaps(interval, effort))) continue
      found.push({ start: effort.start, end: effort.end })
    }
  }

  let series: Effort[] = []
  for (const effort of efforts) {
    if (isSeries([...series, effort])) {
      series.push(effort)
      continue
    }
    addSeries(series)
    // The last effort can open the next series, for example after a longer break
    const last = series[series.length - 1]
    if (series.length < SHORT_SERIES_MIN_COUNT && last && isSeries([last, effort])) {
      series = [last, effort]
    } else series = isSeries([effort]) ? [effort] : []
  }
  addSeries(series)

  merged.push(...found)
  merged.sort((a, b) => a.start - b.start)
}

type NormalizedPlannedDetectionStep = {
  id: string
  name?: string
  durationSeconds: number
  type: Interval['type']
  /** Paces given as time per distance are converted to m/s, so higher is always harder. */
  metricTarget: number | null
  /** Unit of `metricTarget`, empty when the plan does not say. */
  metricUnits: string
  cadence: number | null
  ramp: boolean
}

/**
 * A planned step whose target sits at or above this fraction of threshold is
 * working, whatever its label says. Shared by every planned-step classifier so
 * the promotion and the demotion below use one number (CW-402, CW-414).
 */
export const PLANNED_WORK_INTENSITY_FACTOR = 0.8

const PLANNED_RECOVERY_TOKENS = [
  'rest',
  // 'recover' rather than 'recovery' so 'Recover', 'Recovery' and 'Recovering'
  // all match — the type-side rule this replaced already used the short form.
  'recover',
  'cooldown',
  'warmup',
  'recuperación',
  'recuperacion',
  'enfriamiento',
  'descanso'
]

export type PlannedStepTypeEvidence = {
  /** The structured step type, e.g. 'Warmup' | 'Active' | 'Rest' | 'Cooldown'. */
  type?: unknown
  /**
   * The step's free-text, user-authored name. Evidence, never an override: see
   * the intensity veto below and the note on `flattenPlannedStepsForDetection`.
   */
  name?: unknown
  /**
   * This step's target expressed as a fraction of threshold
   * (`toIntensityFactorFromTarget`). Pass it whenever the athlete's references
   * are resolvable; leave it out when they are not — it only ever *vetoes* a
   * recovery label, so its absence reproduces the label-only classification.
   */
  intensityFactor?: number | null
}

/**
 * THE planned-step type normaliser. One rule, used by every path that has to
 * decide whether a planned step is work.
 *
 * The rule (lifted from `flattenPlannedSteps` in `workout-analysis-facts.ts`,
 * which has always had it right):
 *
 * 1. Warmup and cooldown are STRUCTURAL, not intensity-based — a warmup ramp
 *    can pass through work intensity and is still a warmup — so a `warm`/`cool`
 *    type wins outright.
 * 2. A recovery token in the type OR in the name marks the step recovery...
 * 3. ...unless the step's own numeric target contradicts it. A step prescribed
 *    at >= 80% of threshold is work no matter what it is called.
 *
 * Rule 3 is the point. A step name is user-authored free text — the analysis
 * prompt itself tells the model that step names carry stale labels and must
 * never override the structured values — and this used to be the one place that
 * let free text beat a structured numeric target. Two normalisers disagreed:
 * the facts layer promoted a work-intensity `Recovery` step to WORK on its
 * intensity factor (CW-402), and then detection re-derived the type from the
 * name and demoted it straight back, which is most recovery-labelled steps
 * ("Recovery", "Recovery Jog", "Rest"). CW-414 folded both into this function.
 *
 * Returns `undefined` only when there is no evidence at all (no type, no name).
 */
export function normalizePlannedStepType(
  step: PlannedStepTypeEvidence
): Interval['type'] | undefined {
  const type = String(step.type ?? '').toLowerCase()
  const name = String(step.name ?? '').toLowerCase()
  if (!type && !name) return undefined

  if (type.includes('warm') || name.includes('calentamiento')) return 'WARMUP'
  if (type.includes('cool') || name.includes('enfriamiento')) return 'COOLDOWN'

  const hasRecoveryLabel = PLANNED_RECOVERY_TOKENS.some(
    (token) => type.includes(token) || name.includes(token)
  )
  if (!hasRecoveryLabel) return 'WORK'

  const intensityFactor = Number(step.intensityFactor)
  const targetSaysWork =
    Number.isFinite(intensityFactor) && intensityFactor >= PLANNED_WORK_INTENSITY_FACTOR
  return targetSaysWork ? 'WORK' : 'RECOVERY'
}

/** How far below a harder step a target has to be, as a fraction of threshold, to be easy. */
const EASY_STEP_MIN_GAP = 0.15
/** Easy steps up to this long are recovery, longer ones can be an endurance block. */
const EASY_STEP_SHORT_SEC = 180
/** After an effort a step up to this long is recovery too, if it is far easier. */
const LONG_RECOVERY_MAX_SEC = 300
const LONG_RECOVERY_MIN_GAP = 0.25
/** Heart rate and pace differ less between effort and recovery than power does. */
const LONG_RECOVERY_MIN_GAP_HR_PACE = 0.2
/** The easy part of a repeat can be this long, and up to this fraction of threshold. */
const REPEAT_RECOVERY_MAX_SEC = 600
const REPEAT_RECOVERY_MAX_FACTOR = { power: 0.65, heartRate: 0.75, pace: 0.75, rpe: 0.4 }
/** Only power this low makes it recovery when it is longer than the effort, up to this ratio. */
const REPEAT_RECOVERY_LONGER_MAX_FACTOR = 0.6
const REPEAT_RECOVERY_LONGER_MAX_RATIO = 1.5
/** Targets up to this fraction of threshold (zone 1) are recovery at any length. */
const EASY_STEP_ZONE_1_FACTOR = 0.55
/** The same limit for RPE, where 4 out of 10 is already an endurance effort. */
const EASY_STEP_ZONE_1_RPE_FACTOR = 0.3
/** Longest step next to the first or last effort that is a warm-up or cool-down, not a ride. */
const EASY_STEP_EDGE_MAX_SEC = 1200

/** Steps up to this fraction of threshold are endurance next to a main set, harder ones tempo. */
const ENDURANCE_MAX_FACTOR = { power: 0.75, rpe: 0.5 }
/** Shortest total time of the repeated efforts that make a session an interval session. */
const MAIN_SET_MIN_SEC = 300
/** Longer steps are blocks of their own, not repeats of a set. */
const MAIN_SET_REPEAT_MAX_SEC = 2700
/** Longest step of a warm-up that is itself hard, such as a one-minute opener. */
const PRIMING_STEP_MAX_SEC = 180
/** Longest warm-up step just above the limit of easy steps, in a warm-up that gets harder. */
const WARMUP_BUILD_MAX_SEC = 600
const WARMUP_BUILD_MAX_FACTOR = 0.86
/** Longest step of a warm-up that starts easy and gets harder step by step, up to threshold. */
const WARMUP_RAMP_STEP_MAX_SEC = 300
const WARMUP_RAMP_START_FACTOR = 0.65
const WARMUP_RAMP_MAX_FACTOR = 1
/** Hard steps with a recovery between them whose lengths differ by less than this are repeats. */
const WARMUP_RAMP_REPEAT_RATIO = 2
/** Repeats that add up to this much are a set of their own, whatever comes after them. */
const PRIMING_MAX_SEC = 240
/** Hard steps of a warm-up add up to at most this share of the main set. */
const PRIMING_MAX_SHARE = 1 / 3
/** More equal repeats than this are a set of their own. */
const PRIMING_MAX_REPEATS = 5

export type PlannedStepContextEvidence = PlannedStepTypeEvidence & {
  /** 0 or empty for untimed steps. */
  durationSeconds?: number | null
  /** The metric `intensityFactor` comes from. */
  metric?: 'power' | 'heartRate' | 'pace' | 'rpe' | null
  ramp?: boolean
}

/**
 * Types of all steps of a plan, in the order they are performed (CW-1182).
 *
 * Applies `normalizePlannedStepType` to each step, and then reads the ones without
 * a recovery label against their neighbours: plans often type the easy part of a
 * repeat `Active`. Such a step is recovery when its target is clearly below a
 * work-intensity step (`PLANNED_WORK_INTENSITY_FACTOR` or more) on both sides, or
 * directly next to one at the start or end of the efforts. A longer one is recovery when
 * it is the easy part of a repeated pattern and not much longer than the effort (CW-1363).
 *
 * A session with a main set of repeated efforts (CW-1298) has more that is not one of
 * its intervals: easy steps and ramps of any length before and after the efforts, and a
 * few short hard steps that open the legs before the main set, which become a warm-up.
 *
 * Everything else stays work: steps without a target, longer endurance blocks between
 * intervals, and all steps of a session without a harder one.
 */
export function resolvePlannedStepTypes(
  steps: PlannedStepContextEvidence[]
): Array<Interval['type'] | undefined> {
  const types = steps.map((step) => normalizePlannedStepType(step))
  const factors = steps.map((step) =>
    typeof step.intensityFactor === 'number' && Number.isFinite(step.intensityFactor)
      ? step.intensityFactor
      : null
  )
  const isWork = (index: number) => (types[index] ?? 'WORK') === 'WORK'
  const hardLevels = factors.map((factor, index) =>
    factor !== null && factor >= PLANNED_WORK_INTENSITY_FACTOR && isWork(index) ? factor : 0
  )

  let hardest = 0
  const hardestBefore = hardLevels.map((level) => {
    const before = hardest
    hardest = Math.max(hardest, level)
    return before
  })
  hardest = 0
  const hardestAfter = [...hardLevels]
    .reverse()
    .map((level) => {
      const after = hardest
      hardest = Math.max(hardest, level)
      return after
    })
    .reverse()

  const isEasyNextTo = (index: number, level: number, minGap = EASY_STEP_MIN_GAP) => {
    const factor = factors[index]
    return (
      typeof factor === 'number' &&
      factor < PLANNED_WORK_INTENSITY_FACTOR &&
      level - factor >= minGap - 1e-9
    )
  }
  const isCandidate = (index: number, maxZone1Seconds: number) => {
    const { durationSeconds, metric, ramp } = steps[index]!
    if (!isWork(index) || ramp) return false
    const seconds = Number(durationSeconds) || 0
    if (seconds <= EASY_STEP_SHORT_SEC) return true
    const limit = metric === 'rpe' ? EASY_STEP_ZONE_1_RPE_FACTOR : EASY_STEP_ZONE_1_FACTOR
    return factors[index]! <= limit + 1e-9 && seconds <= maxZone1Seconds
  }

  const longRecoveryMinGap = (index: number) => {
    const { metric } = steps[index]!
    return metric === 'heartRate' || metric === 'pace'
      ? LONG_RECOVERY_MIN_GAP_HR_PACE
      : LONG_RECOVERY_MIN_GAP
  }
  const isLongRecovery = (index: number, level: number) => {
    const { durationSeconds, ramp } = steps[index]!
    return (
      isWork(index) &&
      !ramp &&
      Number(durationSeconds) <= LONG_RECOVERY_MAX_SEC &&
      isEasyNextTo(index, level, longRecoveryMinGap(index))
    )
  }

  // The easy part of a repeat, such as 6 minutes after each of three 12-minute efforts: far
  // easier than the effort before it, about as long at most, and in a pattern that repeats
  // (CW-1363)
  const isEasyPartOfRepeat = (index: number) => {
    const { durationSeconds, metric, ramp } = steps[index]!
    const seconds = Number(durationSeconds) || 0
    const factor = factors[index]
    if (!isWork(index) || ramp || typeof factor !== 'number' || seconds <= 0) return false
    // An effort can have several steps, such as 8 minutes and then 4 harder ones
    let effortSeconds = 0
    for (let step = index - 1; hardLevels[step]! > 0; step--) {
      effortSeconds += Number(steps[step]!.durationSeconds) || 0
    }
    const isVeryEasy = metric === 'power' && factor <= REPEAT_RECOVERY_LONGER_MAX_FACTOR + 1e-9
    return (
      seconds <= REPEAT_RECOVERY_MAX_SEC &&
      seconds <= effortSeconds * (isVeryEasy ? REPEAT_RECOVERY_LONGER_MAX_RATIO : 1) &&
      factor <= REPEAT_RECOVERY_MAX_FACTOR[metric ?? 'power'] + 1e-9 &&
      isEasyNextTo(index, hardLevels[index - 1]!, longRecoveryMinGap(index))
    )
  }
  const easyParts = steps.flatMap((_, index) => (isEasyPartOfRepeat(index) ? [index] : []))
  const isRepeatRecovery = (index: number) =>
    easyParts.includes(index) &&
    ((hardLevels[index + 1]! > 0 && areSameEffort(steps, factors, index - 1, index + 1)) ||
      easyParts.some((other) => other !== index && areSameEffort(steps, factors, index, other)))
  const repeatRecoveries = steps.map((_, index) => isRepeatRecovery(index))

  const isBetween = steps.map((_, index) => {
    const level = Math.min(hardestBefore[index]!, hardestAfter[index]!)
    return (
      (isEasyNextTo(index, level) && isCandidate(index, Infinity)) ||
      isLongRecovery(index, level) ||
      repeatRecoveries[index]!
    )
  })
  isBetween.forEach((between, index) => {
    if (between) types[index] = 'RECOVERY'
  })

  // Before the first and after the last effort only an unbroken run of easy steps counts
  const markEdge = (indexes: number[], isAfterEfforts: boolean) => {
    let level = 0
    for (const index of indexes) {
      if (hardLevels[index]) level = hardLevels[index]!
      else if (types[index] === 'RECOVERY') continue
      else if (
        (isEasyNextTo(index, level) && isCandidate(index, EASY_STEP_EDGE_MAX_SEC)) ||
        (isAfterEfforts && isLongRecovery(index, level))
      ) {
        types[index] = 'RECOVERY'
      } else level = 0
    }
  }
  const indexes = steps.map((_, index) => index)
  markEdge(
    indexes.filter((index) => !hardestAfter[index]),
    true
  )
  markEdge(indexes.filter((index) => !hardestBefore[index]).reverse(), false)

  const mainSet = findMainSet(steps, factors, hardLevels)
  if (!mainSet) return types

  // A hard step with its own recovery and then one of a similar length starts a set in which
  // each repeat is harder than the last
  const startsRepeats = (index: number) => {
    if (!hardLevels[index] || hardLevels[index + 1]) return false
    const next = indexes.find((other) => other > index && hardLevels[other]! > 0)
    if (next === undefined) return false
    const [a, b] = [index, next].map((i) => Number(steps[i]!.durationSeconds) || 0)
    return Math.max(a!, b!) < Math.min(a!, b!) * WARMUP_RAMP_REPEAT_RATIO
  }
  // The steps up to the hardest one of a warm-up that gets harder from the start
  const rampEnd = indexes.findIndex((index) => {
    const factor = factors[index]
    return (
      typeof factor !== 'number' ||
      factor < (factors[index - 1] ?? 0) ||
      factor > (index === 0 ? WARMUP_RAMP_START_FACTOR : WARMUP_RAMP_MAX_FACTOR) ||
      !isClearlyBelow(factor, mainSet.level) ||
      !(Number(steps[index]!.durationSeconds) <= WARMUP_RAMP_STEP_MAX_SEC) ||
      startsRepeats(index) ||
      (hardLevels[index]! > 0 &&
        indexes.some((other) => other > index && areSameEffort(steps, factors, index, other)))
    )
  })
  const secondsOf = (group: number[]) =>
    group.reduce((sum, index) => sum + (Number(steps[index]!.durationSeconds) || 0), 0)
  const rampWork = indexes.slice(0, Math.min(rampEnd, mainSet.first)).filter(isWork)
  // More hard riding than that is training of its own, such as a progressive tempo block
  if (secondsOf(rampWork.filter((index) => hardLevels[index]! > 0)) <= PRIMING_MAX_SEC) {
    for (const index of rampWork) types[index] = 'WARMUP'
  }

  const isEnduranceStep = (index: number) => {
    const { metric } = steps[index]!
    const limit =
      metric === 'rpe' || metric === 'power' ? ENDURANCE_MAX_FACTOR[metric] : Number.MAX_VALUE
    return (
      isWork(index) &&
      (factors[index] ?? Infinity) <= limit + 1e-9 &&
      isEasyNextTo(index, mainSet.level)
    )
  }
  for (const index of indexes) {
    const isOutside = !hardestBefore[index] || !hardestAfter[index]
    if (isOutside && isEnduranceStep(index)) types[index] = 'RECOVERY'
  }

  // An endurance block between the warm-up and the main set belongs to neither
  const [blocks, before] = [true, false].map((isBlock) =>
    indexes.filter(
      (index) => index < mainSet.first && isWork(index) && isEnduranceStep(index) === isBlock
    )
  ) as [number[], number[]]
  const isPriming = (index: number) => {
    const seconds = Number(steps[index]!.durationSeconds) || 0
    const factor = factors[index]
    if (seconds <= 0 || typeof factor !== 'number') return false
    return (
      seconds <= PRIMING_STEP_MAX_SEC ||
      (seconds <= WARMUP_BUILD_MAX_SEC &&
        factor < WARMUP_BUILD_MAX_FACTOR &&
        isClearlyBelow(factor, mainSet.level))
    )
  }
  const openers = before.filter((index) => factors[index]! >= WARMUP_BUILD_MAX_FACTOR)
  const isOwnSet =
    secondsOf(openers) > PRIMING_MAX_SEC ||
    before.some((index) => {
      const repeats = indexes.filter((other) => areSameEffort(steps, factors, index, other))
      return repeats.length > PRIMING_MAX_REPEATS || repeats.at(-1)! > mainSet.first
    })
  if (
    before.every(isPriming) &&
    !isOwnSet &&
    secondsOf(before) <= mainSet.seconds * PRIMING_MAX_SHARE + 1e-9
  ) {
    for (const index of before) types[index] = 'WARMUP'
    for (const index of blocks) types[index] = 'RECOVERY'
  }

  return types
}

function isClearlyBelow(factor: number, level: number): boolean {
  return level - factor >= EASY_STEP_MIN_GAP - 1e-9
}

/** Whether two steps are repeats of one effort: about as long and about as hard. */
function areSameEffort(
  steps: PlannedStepContextEvidence[],
  factors: Array<number | null>,
  a: number,
  b: number
): boolean {
  const [secondsA, secondsB] = [a, b].map((index) => Number(steps[index]!.durationSeconds) || 0)
  return (
    Math.abs(secondsA! - secondsB!) <= Math.max(secondsA!, secondsB!) * 0.1 &&
    Math.abs((factors[a] ?? 0) - (factors[b] ?? 0)) <= 0.05 + 1e-9
  )
}

/**
 * The repeated efforts a session is about: the group of equal hard steps with the most
 * time. Null when no effort is repeated or the repeats are only a few short sprints.
 */
function findMainSet(
  steps: PlannedStepContextEvidence[],
  factors: Array<number | null>,
  hardLevels: number[]
): { first: number; level: number; seconds: number } | null {
  let best: { first: number; level: number; seconds: number } | null = null
  const hard = hardLevels.flatMap((level, index) => {
    const seconds = Number(steps[index]!.durationSeconds) || 0
    return level > 0 && seconds > 0 && seconds <= MAIN_SET_REPEAT_MAX_SEC ? [index] : []
  })
  for (const first of hard) {
    const repeats = hard.filter((index) => areSameEffort(steps, factors, first, index))
    if (repeats.length < 2 || repeats[0] !== first) continue
    const seconds = repeats.reduce((sum, i) => sum + Number(steps[i]!.durationSeconds), 0)
    if (seconds < MAIN_SET_MIN_SEC || seconds <= (best?.seconds ?? 0)) continue
    best = { first, level: hardLevels[first]!, seconds }
  }
  return best
}

function getTargetMidpoint(
  target: PlannedStep['power'] | PlannedStep['heartRate'] | PlannedStep['pace']
) {
  if (!target || typeof target !== 'object') return null
  const value = typeof target.value === 'number' ? target.value : null
  if (value !== null && Number.isFinite(value)) return value
  if (
    target.range &&
    typeof target.range.start === 'number' &&
    typeof target.range.end === 'number' &&
    Number.isFinite(target.range.start) &&
    Number.isFinite(target.range.end)
  ) {
    return (target.range.start + target.range.end) / 2
  }
  return null
}

function getPlannedTargetForMetric(
  step: PlannedStep,
  metricType: 'power' | 'heartrate' | 'pace'
): { value: number | null; units: string } {
  const target =
    metricType === 'power' ? step.power : metricType === 'heartrate' ? step.heartRate : step.pace
  const units = String(target?.units || '')
    .toLowerCase()
    .replace(/\s+/g, '')
  // Another unit, such as a zone, keeps its values.
  const isPace = metricType === 'pace' && paceToMps(1, units) !== null
  const toMps = (pace: number) => paceToMps(pace, units) as number
  if (!target || !isPace) return { value: getTargetMidpoint(target), units }

  const { value, range } = target
  const speed = getTargetMidpoint({
    value: typeof value === 'number' ? toMps(value) : undefined,
    range: range && { start: toMps(range.start), end: toMps(range.end) }
  })
  return { value: speed, units: 'm/s' }
}

function flattenPlannedStepsForDetection(
  steps: PlannedStep[] | undefined,
  metricType: 'power' | 'heartrate' | 'pace'
): NormalizedPlannedDetectionStep[] {
  const flattened: NormalizedPlannedDetectionStep[] = []
  for (const { step, path } of listExecutablePlannedSteps(steps)) {
    const durationSeconds = Number(step.durationSeconds || step.duration || 0)
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) continue
    // The free-text name is offered ONLY when the step carries no type at all.
    //
    // This layer cannot resolve an intensity factor — it never sees the
    // athlete's references — so it has no way to check a name against the
    // step's structured target, and `normalizePlannedStepType`'s intensity veto
    // cannot fire here. A plan that reached detection through the facts layer
    // has already been classified once by that same function WITH the intensity
    // factor (`toDetectionPlannedSteps`), so its type is a resolved answer, not
    // a raw label. Re-reading the name over it is exactly the bug: it demoted
    // every step the CW-402 promotion had just moved to WORK, because those
    // steps are named "Recovery" (CW-414). With no type, the name is the only
    // evidence there is, and it is used as before.
    const resolvedType =
      normalizePlannedStepType({
        type: step.type,
        name: step.type ? undefined : step.name
      }) ?? 'WORK'
    const target = getPlannedTargetForMetric(step, metricType)
    flattened.push({
      id: `step-${path}`,
      name: step.name,
      durationSeconds,
      type: resolvedType,
      metricTarget: target.value,
      metricUnits: target.units,
      cadence:
        typeof step.cadence === 'number' && Number.isFinite(step.cadence) ? step.cadence : null,
      ramp: Boolean(step.ramp || resolvedType === 'COOLDOWN')
    })
  }
  return flattened
}

/**
 * Index of the LAST sample belonging to a step that ends at `targetTime`.
 *
 * Segment ends are inclusive (see the boundary convention on `detectIntervals`),
 * so a step owns every sample recorded strictly before its end time and the
 * first sample at or after that time is the next step's opening sample. This
 * used to return that next-step sample instead, which pushed the step's own end
 * one sample too far and — because the following step then started at
 * `endIdx + 1` — pushed its start one sample too far as well. Every planned
 * segment came back as [N+1, M+1] (CW-426).
 *
 * Never returns less than `fallbackIndex`, so a step always keeps one sample.
 */
function findLastIndexBeforeTime(times: number[], targetTime: number, fallbackIndex: number) {
  for (let index = fallbackIndex; index < times.length; index++) {
    const time = times[index]
    if (time !== undefined && time >= targetTime) return Math.max(fallbackIndex, index - 1)
  }
  // Every remaining sample precedes the target: the step runs to the end.
  return times.length - 1
}

function computeSegmentAverage(
  data: number[] | undefined,
  start: number,
  end: number
): number | null {
  if (!data || data.length === 0 || start > end) return null
  const values = data.slice(start, end + 1).filter((value) => Number.isFinite(value))
  if (values.length === 0) return null
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function normalizeMetricDelta(
  actualValue: number | null,
  targetValue: number | null,
  metricType: 'power' | 'heartrate' | 'pace',
  threshold?: number
) {
  if (
    actualValue === null ||
    targetValue === null ||
    !Number.isFinite(actualValue) ||
    !Number.isFinite(targetValue) ||
    targetValue <= 0
  ) {
    return null
  }

  if (metricType === 'power' || metricType === 'heartrate') {
    const denominator = threshold && threshold > 0 ? threshold : targetValue
    return Math.abs(actualValue - targetValue) / Math.max(1, denominator)
  }

  return Math.abs(actualValue - targetValue) / targetValue
}

/**
 * Score `candidateIndex` as the INCLUSIVE last sample of `currentStep` — the
 * "before" window ends on it and the "after" window opens at `candidateIndex + 1`.
 * This scorer always used the inclusive reading; it was the seed boundary handed
 * to it that did not (CW-426).
 */
function scoreBoundaryCandidate(params: {
  candidateIndex: number
  currentStartIdx: number
  endLimitIdx: number
  expectedBoundaryIdx: number
  values: number[]
  smoothed: number[]
  cadenceValues?: number[]
  metricType: 'power' | 'heartrate' | 'pace'
  threshold?: number
  currentStep: NormalizedPlannedDetectionStep
  nextStep: NormalizedPlannedDetectionStep
}): { score: number; ambiguityNote?: string } {
  const {
    candidateIndex,
    currentStartIdx,
    endLimitIdx,
    expectedBoundaryIdx,
    values,
    smoothed,
    cadenceValues,
    metricType,
    threshold,
    currentStep,
    nextStep
  } = params

  const beforeWindow = Math.max(8, Math.min(45, Math.round(currentStep.durationSeconds * 0.2)))
  const afterWindow = Math.max(8, Math.min(45, Math.round(nextStep.durationSeconds * 0.2)))
  const beforeStart = Math.max(currentStartIdx, candidateIndex - beforeWindow)
  const afterEnd = Math.min(endLimitIdx, candidateIndex + afterWindow)

  const beforeAvg = computeSegmentAverage(smoothed, beforeStart, candidateIndex)
  const afterAvg = computeSegmentAverage(smoothed, candidateIndex + 1, afterEnd)
  const beforeCadence = computeSegmentAverage(cadenceValues, beforeStart, candidateIndex)
  const afterCadence = computeSegmentAverage(cadenceValues, candidateIndex + 1, afterEnd)

  let score = 1
  const distancePenalty =
    Math.abs(candidateIndex - expectedBoundaryIdx) / Math.max(10, beforeWindow)
  score -= Math.min(distancePenalty, 1.5) * 0.4

  const currentDelta = normalizeMetricDelta(
    beforeAvg,
    currentStep.metricTarget,
    metricType,
    threshold
  )
  if (currentDelta !== null) score += Math.max(0, 1 - currentDelta * 4) * 0.7

  const nextDelta = normalizeMetricDelta(afterAvg, nextStep.metricTarget, metricType, threshold)
  if (nextDelta !== null) score += Math.max(0, 1 - nextDelta * 4) * 0.7

  if (currentStep.cadence !== null && beforeCadence !== null) {
    score += Math.max(0, 1 - Math.abs(beforeCadence - currentStep.cadence) / 12) * 0.35
  }
  if (nextStep.cadence !== null && afterCadence !== null) {
    score += Math.max(0, 1 - Math.abs(afterCadence - nextStep.cadence) / 12) * 0.35
  }

  if (beforeAvg !== null && afterAvg !== null) {
    const transitionDelta = afterAvg - beforeAvg
    if (currentStep.type === 'WORK' && nextStep.type === 'RECOVERY') {
      score += transitionDelta < -Math.max(2, beforeAvg * 0.05) ? 0.9 : -0.5
    } else if (currentStep.type === 'RECOVERY' && nextStep.type === 'WORK') {
      score += transitionDelta > Math.max(2, beforeAvg * 0.05) ? 0.9 : -0.5
    } else if (currentStep.type === 'WORK' && nextStep.type === 'COOLDOWN') {
      score += transitionDelta < -Math.max(2, beforeAvg * 0.05) ? 0.8 : -0.3
    } else if (currentStep.type === 'RECOVERY' && nextStep.type === 'COOLDOWN') {
      score += transitionDelta < -Math.max(1.5, beforeAvg * 0.03) ? 1.1 : -0.2
      const tailTrend =
        afterEnd > candidateIndex + 6
          ? (smoothed[afterEnd] || 0) - (smoothed[candidateIndex + 1] || 0)
          : 0
      if (nextStep.ramp || nextStep.type === 'COOLDOWN') {
        score += tailTrend < 0 ? 0.7 : -0.2
      }
    }
  }

  const durationRatio =
    (candidateIndex - currentStartIdx + 1) / Math.max(1, Math.round(currentStep.durationSeconds))
  let ambiguityNote: string | undefined
  if (currentStep.type === 'RECOVERY' && nextStep.type === 'COOLDOWN' && durationRatio > 1.35) {
    ambiguityNote =
      'Late recovery/cooldown split is ambiguous; boundary inferred from planned structure.'
    score -= 0.2
  }

  return { score, ambiguityNote }
}

/** How far, in samples, a detected edge may move to reach the actual step. */
const EDGE_SEARCH_SAMPLES = 15
/** Samples averaged on each side of a possible edge. */
const EDGE_CONTRAST_SAMPLES = 10
/** Smaller changes than this share of the higher side are noise, not a step. */
const EDGE_MIN_CONTRAST = 0.15
/** Below the gain of moving a clean edge by one sample, which is 1 / (1 - 1 / EDGE_CONTRAST_SAMPLES). */
const EDGE_CLEAR_GAIN = 1.1

/**
 * Move an edge found on a smoothed signal to the sharpest nearby change in the
 * recorded values. `edge` is the first sample of the later segment, and the result
 * is too. `first` and `last` are the outer samples of the two segments it separates.
 *
 * A clean step is found exactly. The edge stays where it was when there is no clear
 * step, for example inside a ramp or between two steps with the same target.
 */
function refineStepEdge(
  values: number[],
  edge: number,
  first: number,
  last: number,
  {
    search = EDGE_SEARCH_SAMPLES,
    contrast = EDGE_CONTRAST_SAMPLES,
    direction: plannedDirection
  }: {
    search?: number
    contrast?: number
    /** 1 when the later segment is the harder one, -1 when it is the easier one. */
    direction?: number
  } = {}
): number {
  const mean = (from: number, to: number) => {
    let sum = 0
    for (let i = from; i <= to; i++) sum += values[i] || 0
    return sum / (to - from + 1)
  }
  const contrastAt = (index: number) => {
    const before = mean(index - contrast, index - 1)
    const after = mean(index, index + contrast - 1)
    return { delta: after - before, level: Math.max(before, after) }
  }

  const from = Math.max(edge - search, first + contrast)
  const to = Math.min(edge + search, last - contrast + 1)
  if (from > edge || to < edge) return edge

  const wide = search + contrast
  const direction =
    plannedDirection ??
    Math.sign(
      mean(edge, Math.min(last, edge + wide)) - mean(Math.max(first, edge - wide), edge - 1)
    )

  let best = edge
  let bestDelta = 0
  for (let index = from; index <= to; index++) {
    const { delta, level } = contrastAt(index)
    const directed = delta * direction
    if (directed < level * EDGE_MIN_CONTRAST) continue
    const isCloser = Math.abs(index - edge) < Math.abs(best - edge)
    if (directed > bestDelta || (directed === bestDelta && isCloser)) {
      best = index
      bestDelta = directed
    }
  }
  // An edge with a planned place only moves for more than the noise in a short window
  if (plannedDirection && bestDelta <= contrastAt(edge).delta * direction * EDGE_CLEAR_GAIN) {
    return edge
  }
  return best
}

/** Longest part of each step, in samples, used to judge the noise around a planned edge. */
const PLANNED_EDGE_NOISE_SAMPLES = 120
/** Smaller steps than this many standard deviations of the noise cannot be placed exactly. */
const PLANNED_EDGE_MIN_STEP = 1.5
/** How much better, in units of the noise variance, a place must fit than the planned one. */
const PLANNED_EDGE_MIN_GAIN = 8

/**
 * Like `refineStepEdge`, for an edge with a planned place. The plan is usually right, so
 * noise must not move an edge away from it: another place is used only when it explains
 * the recorded values clearly better than the planned one would by chance.
 *
 * `edge` is the edge found so far and `plannedEdge` the one the plan expects, both as the
 * first sample of the later step. The result is that too. `first` and `last` are the outer
 * samples of the two steps.
 *
 * Each place splits the same window in two parts with their own mean, and is rated by the
 * squared error that leaves. Power noise lasts for several samples, which makes chance
 * improvements larger, so the noise variance is raised to match.
 */
function refinePlannedEdge(
  values: number[],
  edge: number,
  plannedEdge: number,
  first: number,
  last: number
): number {
  const wide = EDGE_SEARCH_SAMPLES + EDGE_CONTRAST_SAMPLES
  const start = Math.max(first, edge - wide)
  const end = Math.min(last, edge + wide - 1)
  const from = Math.max(edge - EDGE_SEARCH_SAMPLES, start + EDGE_CONTRAST_SAMPLES)
  const to = Math.min(edge + EDGE_SEARCH_SAMPLES, end - EDGE_CONTRAST_SAMPLES + 1)
  if (from > edge || to < edge) return edge

  /** Means on both sides of `index`, and the squared error they leave. */
  const split = (index: number, low: number, high: number) => {
    const part = (a: number, b: number) => {
      let sum = 0
      let squares = 0
      for (let i = a; i <= b; i++) {
        const value = values[i] || 0
        sum += value
        squares += value * value
      }
      return { mean: sum / (b - a + 1), error: squares - (sum * sum) / (b - a + 1) }
    }
    const before = part(low, index - 1)
    const after = part(index, high)
    return { before: before.mean, after: after.mean, error: before.error + after.error }
  }

  let best = edge
  let bestError = Infinity
  for (let index = from; index <= to; index++) {
    const { error } = split(index, start, end)
    if (error < bestError) {
      best = index
      bestError = error
    }
  }

  const nearby = split(best, start, end)
  const minStep = Math.max(nearby.before, nearby.after) * EDGE_MIN_CONTRAST
  if (Math.abs(nearby.after - nearby.before) < minStep) return edge

  const low = Math.max(first, best - PLANNED_EDGE_NOISE_SAMPLES)
  const high = Math.min(last, best + PLANNED_EDGE_NOISE_SAMPLES - 1)
  const { before, after, error } = split(best, low, high)
  const variance = error / (high - low + 1)
  if (Math.abs(after - before) < Math.sqrt(variance) * PLANNED_EDGE_MIN_STEP) return edge

  let products = 0
  for (let i = low + 1; i <= high; i++) {
    const residual = (values[i] || 0) - (i < best ? before : after)
    products += residual * ((values[i - 1] || 0) - (i - 1 < best ? before : after))
  }
  const correlation = error > 0 ? Math.min(0.9, Math.max(0, products / error)) : 0
  const noise = (variance * (1 + correlation)) / (1 - correlation)

  const reference = plannedEdge >= from && plannedEdge <= to ? plannedEdge : edge
  const gain = split(reference, start, end).error - bestError
  return gain > noise * PLANNED_EDGE_MIN_GAIN ? best : reference
}

/** Seconds between the start offsets tried for a plan. */
const PLAN_OFFSET_STEP_SEC = 5
/** Longest extra time before the first planned change that is looked for. */
const PLAN_MAX_OFFSET_SEC = 1800
/** How much better (in correlation) a shifted plan must fit than a stretched one. */
const PLAN_FIT_MARGIN = 0.1

/**
 * How hard each planned step is compared with the others: its target, or only work
 * against not work when the targets cannot be compared with each other.
 */
function resolvePlannedLevels(steps: NormalizedPlannedDetectionStep[]): number[] {
  const targets = steps.map((step) => step.metricTarget ?? 0)
  const isWork = steps.map((step) => step.type === 'WORK')
  const workLevels = isWork.map((work) => (work ? 1 : 0))

  const lowest = Math.min(...targets)
  if (!(lowest > 0)) return workLevels
  // Mixed units, such as a ratio next to watts or m/s, also when they are not named
  if (steps.some((step) => step.metricUnits !== steps[0]!.metricUnits)) return workLevels
  if (Math.max(...targets) / lowest >= 20) return workLevels

  // Work below the other steps means a pace whose unit is missing: higher is slower
  const average = (work: boolean) => {
    const group = targets.filter((_, index) => isWork[index] === work)
    return group.reduce((sum, target) => sum + target, 0) / group.length
  }
  return average(true) <= average(false) ? workLevels : targets
}

/**
 * Expected end time of each planned step on the recorded clock.
 *
 * Stretching the plan over the whole recording is right only when every step was
 * longer or shorter by the same share. A longer warmup or cooldown is far more
 * common, and stretching then moves every boundary by minutes, more than the later
 * boundary search can repair. So the plan is also tried at its own length, with the
 * first and last steps taking up the difference, and that is used when it clearly
 * fits the recorded values better.
 *
 * The result is shorter than the plan when the recording stops before the last steps. `fit` says
 * how well it matches the recorded values.
 */
function resolvePlannedStepEndTimes(
  times: number[],
  values: number[],
  steps: NormalizedPlannedDetectionStep[],
  firstStepCanBeCut: boolean
): { endTimes: number[]; fit: number } {
  const firstTime = times[0]!
  const lastTime = times[times.length - 1]!
  const actualDuration = lastTime - firstTime
  const plannedDuration = steps.reduce((sum, step) => sum + step.durationSeconds, 0)

  let elapsed = 0
  const plannedEnds = steps.map((step) => (elapsed += step.durationSeconds))
  const stretched = plannedEnds.map((end) => firstTime + (end * actualDuration) / plannedDuration)

  const levels = resolvePlannedLevels(steps)

  const prefix = [0]
  let sumSquares = 0
  for (const value of values) {
    const safe = value || 0
    prefix.push(prefix[prefix.length - 1]! + safe)
    sumSquares += safe * safe
  }
  const count = values.length
  const valueSum = prefix[count]!

  const firstIndexAt = (time: number) => {
    let low = 0
    let high = count
    while (low < high) {
      const middle = (low + high) >> 1
      if (times[middle]! < time) low = middle + 1
      else high = middle
    }
    return low
  }

  /** Correlation between the recorded values and the planned levels, or -1 without one. */
  const fit = (endTimes: number[]) => {
    let from = 0
    let levelSum = 0
    let levelSquares = 0
    let products = 0
    endTimes.forEach((endTime, index) => {
      const to = index === endTimes.length - 1 ? count : firstIndexAt(endTime)
      const level = levels[index]!
      levelSum += level * (to - from)
      levelSquares += level * level * (to - from)
      products += level * (prefix[to]! - prefix[from]!)
      from = to
    })
    const spread =
      (count * levelSquares - levelSum * levelSum) * (count * sumSquares - valueSum * valueSum)
    return spread > 0 ? (count * products - levelSum * valueSum) / Math.sqrt(spread) : -1
  }

  let best = stretched
  const stretchedFit = fit(stretched)
  let bestFit = stretchedFit + PLAN_FIT_MARGIN

  // Extra or missing time can only belong to the first step when it is not a rep itself
  const canShift = steps[0]!.type !== 'WORK'
  const firstStep = steps[0]!.durationSeconds
  const minOffset = canShift
    ? -Math.floor(firstStepCanBeCut ? firstStep - PLAN_OFFSET_STEP_SEC : firstStep / 2)
    : 0
  const maxOffset = canShift ? PLAN_MAX_OFFSET_SEC : 0
  const stoppedEarly = actualDuration < plannedDuration * 0.9

  // No shift first, so that it wins a tie
  const offsets = [0]
  for (let offset = PLAN_OFFSET_STEP_SEC; offset <= maxOffset; offset += PLAN_OFFSET_STEP_SEC) {
    offsets.push(offset)
  }
  for (let offset = PLAN_OFFSET_STEP_SEC; offset <= -minOffset; offset += PLAN_OFFSET_STEP_SEC) {
    offsets.push(-offset)
  }

  for (const offset of offsets) {
    const ends = plannedEnds.map((end) => firstTime + offset + end)
    const started = ends.filter((_, index) => {
      const start = index === 0 ? firstTime : ends[index - 1]!
      return lastTime - start >= Math.min(20, steps[index]!.durationSeconds / 2)
    })
    // Leaving out planned steps needs a recording that is clearly too short for them
    if (started.length < 2) continue
    if (started.length < steps.length && (!stoppedEarly || Math.abs(offset) > 120)) continue

    const candidateFit = fit(started)
    if (candidateFit > bestFit) {
      best = started
      bestFit = candidateFit
    }
  }

  return { endTimes: best, fit: best === stretched ? stretchedFit : bestFit }
}

/**
 * The seconds recorded up to each sample: `times` without the recording pauses. Without a
 * pause this is `times` itself.
 */
function toRecordedClock(times: number[]): number[] {
  const pauseAfter = estimatePauseGapSeconds(times)
  const hasPause = times.some((time, index) => index > 0 && time - times[index - 1]! > pauseAfter)
  if (!hasPause || !hasUsableClock(times)) return times

  let elapsed = times[0]!
  return sampleCoverageSeconds(times).map((seconds, index) =>
    index === 0 ? elapsed : (elapsed += seconds)
  )
}

/**
 * `resolvePlannedStepEndTimes` for a recording with pauses, as times on the `recorded` clock.
 * An athlete can pause in the middle of the plan, or record only the efforts and pause for each
 * recovery. Both are tried, and the one that fits the recorded values better is used.
 */
function resolveEndTimesAroundPauses(
  times: number[],
  recorded: number[],
  values: number[],
  steps: NormalizedPlannedDetectionStep[],
  firstStepCanBeCut: boolean
): number[] {
  const withPauses = resolvePlannedStepEndTimes(times, values, steps, firstStepCanBeCut)
  if (recorded === times) return withPauses.endTimes
  const withoutPauses = resolvePlannedStepEndTimes(recorded, values, steps, firstStepCanBeCut)
  if (withoutPauses.fit > withPauses.fit) return withoutPauses.endTimes

  const lastRecorded = recorded[recorded.length - 1]!
  return withPauses.endTimes.map((end) => {
    const index = times.findIndex((time) => time >= end)
    return index < 0 ? lastRecorded : recorded[index]!
  })
}

/** Seconds between the boundaries tried when the steps of a plan are placed one by one. */
const ALIGN_STEP_SEC = 5
/** How far a boundary may move from its place in the plan. */
const ALIGN_MAX_SHIFT_SEC = 600
/**
 * How much later the first interval, and all steps after it, may start in addition. Only that
 * one: an interval found long after the previous ones is more likely another effort than a late
 * repeat, and would hide that one was skipped.
 */
const ALIGN_LATE_STARTS_SEC = [0, 600, 1200]
/**
 * After a late start the other intervals are late by about as much. One that is off by more
 * than this is another effort, and the first planned interval was skipped.
 */
const ALIGN_LATE_MAX_DRIFT_SEC = 240
/** After a late start each interval was ridden this close to its level, as a share of the contrast. */
const ALIGN_LATE_MAX_MISS = 0.3
/** Below this relative difference between hard and easy, nothing tells the steps apart. */
const ALIGN_MIN_CONTRAST = 0.15
/** Seconds of riding at the wrong level that a new alignment has to explain in addition. */
const ALIGN_MIN_GAIN_SEC = 30
/** What a changed step costs, per second and at most, compared with a second at the wrong level. */
const ALIGN_WORK_COST = 0.5
const ALIGN_EASY_COST = 0.1
const ALIGN_EASY_MAX_COST = 20
const ALIGN_EDGE_COST = 0.02
/** Most intervals that are looked for as missing. */
const ALIGN_MAX_MISSING = 3
/** An interval keeps this share of its length, so that one that was cut short is not a full one. */
const ALIGN_MIN_WORK_SHARE = 0.95

/**
 * Place the steps one by one where the recording shows them (CW-1298).
 *
 * `resolvePlannedStepEndTimes` moves or stretches the plan as a whole. An athlete who takes
 * one longer break, or starts the first interval late and cuts a recovery short, has steps
 * that are off by different amounts, and then an average mixes the interval with the riding
 * next to it. This tries every length of every step and keeps the best combination: seconds at
 * the wrong level count against it, and so does a length that differs from the plan, more
 * for intervals than for the easy parts. `endTimes` stays unless the gain is clear.
 *
 * `times` leaves out the pauses that `pauses` lists. A recovery can have been spent in one, so
 * for the easy parts any length with or without the pause is as planned.
 *
 * With `maxMissing`, up to that many intervals may take no time at all. The result is null when
 * that explains the recording no better. `endTimes` is an earlier alignment then. Further from
 * `planEndTimes` than that one could go, only several intervals together may move, such as the
 * second set after a long break. A single one there is another effort.
 */
function alignPlannedStepEndTimes(
  times: number[],
  values: number[],
  steps: NormalizedPlannedDetectionStep[],
  endTimes: number[],
  pauses: RecordingPause[]
): number[]
function alignPlannedStepEndTimes(
  times: number[],
  values: number[],
  steps: NormalizedPlannedDetectionStep[],
  endTimes: number[],
  pauses: RecordingPause[],
  maxMissing: number,
  planEndTimes: number[]
): { endTimes: number[]; missing: Set<number> } | null
function alignPlannedStepEndTimes(
  times: number[],
  values: number[],
  steps: NormalizedPlannedDetectionStep[],
  endTimes: number[],
  pauses: RecordingPause[],
  maxMissing = 0,
  planEndTimes = endTimes
): number[] | { endTimes: number[]; missing: Set<number> } | null {
  const unchanged = maxMissing > 0 ? null : endTimes
  const count = endTimes.length
  const firstTime = times[0]!
  const lastTime = times[times.length - 1]!
  if (count < 3 || steps.some((step) => step.durationSeconds < 2 * ALIGN_STEP_SEC)) return unchanged

  // What the athlete rode at each planned level: the hardest seconds belong to the hardest steps
  const levels = resolvePlannedLevels(steps).slice(0, count)
  const distinct = [...new Set(levels)].sort((a, b) => b - a)
  if (distinct.length < 2) return unchanged
  const secondsPerSample = (lastTime - firstTime) / values.length
  const sorted = values.map((value) => value || 0).sort((a, b) => b - a)
  const expected = new Map<number, number>()
  let used = 0
  distinct.forEach((level, index) => {
    const planned = levels.reduce(
      (sum, other, i) => sum + (other === level ? steps[i]!.durationSeconds : 0),
      0
    )
    const isLowest = index === distinct.length - 1
    const until = isLowest ? sorted.length : used + Math.round(planned / secondsPerSample)
    const chunk = sorted.slice(used, until)
    used = Math.min(until, sorted.length)
    const previous = expected.get(distinct[index - 1]!) ?? 0
    expected.set(
      level,
      chunk.length > 0 ? chunk.reduce((sum, v) => sum + v, 0) / chunk.length : previous
    )
  })
  const highest = expected.get(distinct[0]!)!
  const lowest = expected.get(distinct[distinct.length - 1]!)!
  const contrast = highest - lowest
  if (!(contrast > highest * ALIGN_MIN_CONTRAST)) return unchanged
  if (maxMissing > 0) {
    // The seconds of a missing interval were taken from an easier level above
    const [top, bottom] = [distinct[0]!, distinct[distinct.length - 1]!]
    for (const level of distinct) {
      expected.set(level, lowest + (contrast * (level - bottom)) / (top - bottom))
    }
  }

  // Sprints and stops say little about where a step begins, so they are capped
  const clipped = values.map((value) =>
    Math.min(highest + contrast / 2, Math.max(lowest - contrast / 2, value || 0))
  )
  const sums = [0]
  const squares = [0]
  for (const value of clipped) {
    sums.push(sums[sums.length - 1]! + value)
    squares.push(squares[squares.length - 1]! + value * value)
  }
  const slots = Math.floor((lastTime - firstTime) / ALIGN_STEP_SEC)
  const indexAt: number[] = []
  for (let slot = 0, index = 0; slot <= slots; slot++) {
    while (index < times.length && times[index]! < firstTime + slot * ALIGN_STEP_SEC) index++
    indexAt.push(index)
  }
  indexAt[slots] = times.length
  const sumPauses = (isIncluded: (pause: RecordingPause, sample: number) => boolean) =>
    indexAt.map((sample) =>
      pauses.reduce((sum, pause) => sum + (isIncluded(pause, sample) ? pause.seconds : 0), 0)
    )
  const pausedUpTo = sumPauses(({ index }, sample) => index <= sample)
  const pausedBefore = sumPauses(({ index }, sample) => index < sample)
  /** Length with the pauses in it and next to it. */
  const elapsedSeconds = (from: number, to: number) =>
    (to - from) * ALIGN_STEP_SEC + pausedUpTo[to]! - pausedBefore[from]!

  /** Seconds at the wrong level, plus the price of the changed length. */
  const expectedLevels = levels.map((level) => expected.get(level)!)
  const costOf = (index: number, from: number, to: number) => {
    const level = expectedLevels[index]!
    const [a, b] = [indexAt[from]!, indexAt[to]!]
    const error =
      squares[b]! - squares[a]! - 2 * level * (sums[b]! - sums[a]!) + (b - a) * level * level
    const isWork = steps[index]!.type === 'WORK'
    const recorded = (to - from) * ALIGN_STEP_SEC
    const duration = steps[index]!.durationSeconds
    const change =
      isWork || duration <= recorded
        ? Math.abs(recorded - duration)
        : Math.max(0, duration - elapsedSeconds(from, to))
    const isEdge = index === 0 || index === count - 1
    const price = isWork
      ? change * ALIGN_WORK_COST
      : Math.min(ALIGN_EASY_MAX_COST, change * (isEdge ? ALIGN_EDGE_COST : ALIGN_EASY_COST))
    return (error * secondsPerSample) / (contrast * contrast) + price
  }

  const toSlots = (ends: number[]) =>
    ends.map((end) => Math.min(slots, Math.max(0, Math.round((end - firstTime) / ALIGN_STEP_SEC))))
  const planned = toSlots(endTimes)
  const inPlan = toSlots(planEndTimes)
  planned[count - 1] = slots
  const plannedCost = planned.reduce(
    (sum, to, index) => sum + costOf(index, index === 0 ? 0 : planned[index - 1]!, to),
    0
  )
  // For short intervals less is a clear gain
  const minGain = Math.min(
    ALIGN_MIN_GAIN_SEC,
    ...steps.filter(({ type }) => type === 'WORK').map(({ durationSeconds }) => durationSeconds)
  )
  // No alignment can gain enough
  if (plannedCost < minGain) return unchanged

  // No assignment is better than the nearest level for every sample, so this much is still to come
  const uniqueLevels = [...new Set(expectedLevels)]
  const stillToCome = new Array<number>(slots + 1).fill(0)
  for (let slot = slots - 1; slot >= 0; slot--) {
    let sum = 0
    for (let i = indexAt[slot]!; i < indexAt[slot + 1]!; i++) {
      sum += Math.min(...uniqueLevels.map((level) => (clipped[i]! - level) ** 2))
    }
    stillToCome[slot] = stillToCome[slot + 1]! + (sum * secondsPerSample) / (contrast * contrast)
  }
  let costLimit = plannedCost - minGain

  const reach = ALIGN_MAX_SHIFT_SEC / ALIGN_STEP_SEC
  const firstWork = steps.findIndex((step) => step.type === 'WORK')
  /** Whether all intervals moved together and were ridden, and none was passed over before them. */
  const isLateStart = (aligned: number[]) => {
    const shiftOf = (index: number) =>
      aligned[index - 1]! - (firstTime + planned[index - 1]! * ALIGN_STEP_SEC)
    const shift = shiftOf(firstWork)
    const isTogether = aligned.every(
      (_, index) =>
        index < firstWork ||
        steps[index]!.type !== 'WORK' ||
        Math.abs(shiftOf(index) - shift) <= ALIGN_LATE_MAX_DRIFT_SEC
    )
    if (!isTogether) return false

    const slotAt = (time: number) =>
      time >= lastTime ? slots : Math.round((time - firstTime) / ALIGN_STEP_SEC)
    const isRidden = aligned.every((end, index) => {
      if (index < firstWork || steps[index]!.type !== 'WORK') return true
      const [a, b] = [indexAt[slotAt(aligned[index - 1]!)]!, indexAt[slotAt(end)]!]
      const mean = (sums[b]! - sums[a]!) / Math.max(1, b - a)
      return Math.abs(mean - expectedLevels[index]!) <= contrast * ALIGN_LATE_MAX_MISS
    })
    if (!isRidden) return false

    const window = Math.max(1, Math.round(steps[firstWork]!.durationSeconds / 2 / ALIGN_STEP_SEC))
    const start = slotAt(aligned[firstWork - 1]!)
    const halfway = (expectedLevels[firstWork]! + expectedLevels[firstWork - 1]!) / 2
    for (let from = Math.max(0, planned[firstWork - 1]! - reach); from + window <= start; from++) {
      const [a, b] = [indexAt[from]!, indexAt[from + window]!]
      if (b > a && (sums[b]! - sums[a]!) / (b - a) > halfway) return false
    }
    return true
  }
  const lateSlots = Math.max(
    0,
    (planned[firstWork - 1] ?? 0) - (inPlan[firstWork - 1] ?? 0) - reach
  )
  const latestInPlan = (index: number) =>
    inPlan[index]! + reach + (index >= firstWork - 1 ? lateSlots : 0)
  /** The best alignment that costs less than the limit, with the first interval this much later. */
  const alignWith = (
    late: number,
    isNearPlan = false
  ): { endTimes: number[]; missing: Set<number> } | null => {
    /** Lowest cost of the steps so far for each place, from `low` on, where the last one can end. */
    type Row = { low: number; costs: number[] }
    /** One row for each number of missing intervals so far. */
    let previous: Row[] = [{ low: 0, costs: [0] }]
    const MISSING = -2
    const origins: Array<{ low: number; from: number[] }[]> = []
    for (let index = 0; index < count; index++) {
      const isLast = index === count - 1
      const duration = steps[index]!.durationSeconds / ALIGN_STEP_SEC
      const isWork = steps[index]!.type === 'WORK'
      // The recording can stop in the middle of the last step
      const minShare = isWork ? ALIGN_MIN_WORK_SHARE : 0.45
      const shortest = isLast ? 0 : Math.max(1, Math.ceil(duration * minShare))
      const longest = isWork && !isLast ? Math.ceil(duration * 1.5) + 6 : slots
      const place = planned[index]! + (index >= firstWork - 1 ? late : 0)
      const earliest = late > 0 && index === firstWork - 1 ? place : place - reach
      const low = isLast
        ? slots
        : Math.min(slots, Math.max(1, earliest, isNearPlan ? inPlan[index]! - reach : 1))
      const latest = isNearPlan ? latestInPlan(index) : slots
      const high = isLast ? slots : Math.min(slots, place + reach, latest)
      const canPause = pauses.length > 0 && !isWork && !isLast
      const canBeMissing = isWork && !isLast && index > 0
      const rows: Row[] = []
      const rowOrigins: { low: number; from: number[] }[] = []
      for (let missing = 0; missing <= maxMissing; missing++) {
        const before = previous[missing]
        const withoutStep = canBeMissing ? previous[missing - 1] : undefined
        if (!before && !withoutStep) break
        const next: Row = { low, costs: [] }
        const origin = { low, from: [] as number[] }
        const lastFrom = before ? before.low + before.costs.length - 1 : -1
        for (let to = low; to <= high; to++) {
          let best = Infinity
          let bestFrom = -1
          const end = Math.min(lastFrom, to - (canPause ? 1 : shortest))
          for (let from = Math.max(before?.low ?? 0, to - longest); from <= end; from++) {
            const costBefore = before!.costs[from - before!.low]!
            if (costBefore >= best) continue
            if (canPause && elapsedSeconds(from, to) < shortest * ALIGN_STEP_SEC) continue
            const total = costBefore + costOf(index, from, to)
            if (total < best) {
              best = total
              bestFrom = from
            }
          }
          const costWithout = withoutStep?.costs[to - withoutStep.low] ?? Infinity
          if (costWithout < best) {
            best = costWithout
            bestFrom = MISSING
          }
          next.costs.push(best + stillToCome[to]! > costLimit ? Infinity : best)
          origin.from.push(bestFrom)
        }
        rows.push(next)
        rowOrigins.push(origin)
      }
      if (!rows.some(({ costs }) => costs.some(Number.isFinite))) return null
      origins.push(rowOrigins)
      previous = rows
    }

    // Of the numbers of missing intervals that are allowed, the cheapest
    const totals = previous.map(({ costs }) => costs[0]!)
    let missingCount = totals.indexOf(Math.min(...totals))
    const missing = new Set<number>()
    const aligned = new Array<number>(count)
    let to = slots
    for (let index = count - 1; index >= 0; index--) {
      aligned[index] = to === slots ? lastTime : firstTime + to * ALIGN_STEP_SEC
      const { low, from } = origins[index]![missingCount]!
      if (from[to - low] === MISSING) {
        missing.add(index)
        missingCount--
      } else to = from[to - low]!
    }
    if (late > 0 && !isLateStart(aligned)) return null
    costLimit = Math.min(...totals) - 1
    return { endTimes: aligned, missing }
  }

  // Missing intervals are looked for around steps that were already aligned
  if (maxMissing > 0) {
    const initialLimit = costLimit
    const found = alignWith(0)
    if (!found) return null
    const work = found.endTimes.flatMap((_, index) =>
      steps[index]!.type === 'WORK' ? [index] : []
    )
    const placed = work.map((index) =>
      found.missing.has(index) ? null : (found.endTimes[index] ?? null)
    )
    /** How late the intervals are that lie further from the plan than one alignment can go. */
    const farShifts = (ends: Array<number | null>) =>
      ends.flatMap((end, position) => {
        const index = work[position]!
        const isFar = end !== null && end > firstTime + latestInPlan(index) * ALIGN_STEP_SEC
        return isFar ? [end - planEndTimes[index]!] : []
      })
    const isGroup = (shifts: number[]) =>
      shifts
        .sort((a, b) => a - b)
        .some((shift, i) => i > 0 && shift - shifts[i - 1]! <= ALIGN_LATE_MAX_DRIFT_SEC)
    // Which interval of a set is the missing one can be a tie, so later ones are tried as well
    const isLateSet = placed.some((end, missing) => {
      if (end !== null) return false
      const ends = [...placed]
      for (let next = missing + 1; next < ends.length; next++) {
        ends[next - 1] = ends[next]!
        ends[next] = null
        if (isGroup(farShifts(ends))) return true
      }
      return false
    })
    const far = farShifts(placed)
    if (far.length === 0 || isGroup(far) || isLateSet) return found
    costLimit = initialLimit
    return alignWith(0, true)
  }
  let best = endTimes
  for (const seconds of ALIGN_LATE_STARTS_SEC) {
    if (seconds > 0 && firstWork < 1) break
    best = alignWith(seconds / ALIGN_STEP_SEC)?.endTimes ?? best
  }
  return best
}

/** A gap in the recording: `index` is the first sample after it. */
type RecordingPause = { index: number; seconds: number }

type PlannedPlacementContext = {
  /** The recorded clock, without pauses. */
  times: number[]
  values: number[]
  smoothed: number[]
  metricType: 'power' | 'heartrate' | 'pace'
  threshold?: number
  cadenceValues?: number[]
  refineEdges: boolean
  secondsPerSample: number
  steps: NormalizedPlannedDetectionStep[]
}

/** A planned step and the samples, inclusive, in which it was done. */
type PlannedSegment = {
  step: NormalizedPlannedDetectionStep
  start: number
  end: number
  confidence: number
  ambiguityNote?: string
}

/** Too short for the smoothed signal and the boundary search below. */
function isShortEffortStep(step: NormalizedPlannedDetectionStep): boolean {
  return step.type === 'WORK' && step.durationSeconds < SHORT_EFFORT_MAX_SEC
}

/**
 * The edge next to a short effort, on the recorded values and with windows that fit in the
 * effort. The result is the last sample of `step`.
 */
function locateShortEffortEdge(
  { times, values, steps, secondsPerSample }: PlannedPlacementContext,
  step: NormalizedPlannedDetectionStep,
  nextStep: NormalizedPlannedDetectionStep,
  start: number,
  plannedEnd: number
): number {
  const levels = resolvePlannedLevels(steps)
  const direction = Math.sign(levels[steps.indexOf(nextStep)]! - levels[steps.indexOf(step)]!)
  // The effort can have started earlier or later than planned, and ends that much earlier or later
  const end = isShortEffortStep(step)
    ? findLastIndexBeforeTime(times, times[start]! + step.durationSeconds, start)
    : plannedEnd
  if (direction === 0) return end

  const toSamples = (seconds: number) => Math.max(1, Math.floor(seconds / secondsPerSample))
  const shorter = Math.min(step.durationSeconds, nextStep.durationSeconds)
  const contrast = Math.min(EDGE_CONTRAST_SAMPLES, toSamples(shorter / 2))
  // Not as far as the next effort of a series
  const search = toSamples(
    Math.min(EDGE_SEARCH_SAMPLES, (step.durationSeconds + nextStep.durationSeconds) / 2)
  )
  const last = Math.min(values.length - 1, end + search + contrast)
  return refineStepEdge(values, end + 1, start, last, { search, contrast, direction }) - 1
}

/** Find the samples of each step around its expected end time. */
function locatePlannedSegments(
  context: PlannedPlacementContext,
  stepEndTimes: number[],
  missing: Set<number> = new Set()
): PlannedSegment[] {
  const { times, values, smoothed, cadenceValues, metricType, threshold, refineEdges } = context
  const lastTime = times[times.length - 1]
  const placed = stepEndTimes
    .map((plannedEndTime, index) => ({ plannedEndTime, step: context.steps[index]!, index }))
    .filter(({ index }) => !missing.has(index))
  const segments: PlannedSegment[] = []
  let currentStartIdx = 0

  for (const [index, { step, plannedEndTime }] of placed.entries()) {
    const isLast = index === placed.length - 1
    let endIdx = isLast
      ? times.length - 1
      : findLastIndexBeforeTime(times, plannedEndTime, currentStartIdx)
    let confidence = 0.7
    let ambiguityNote: string | undefined

    if (!isLast) {
      const nextStep = placed[index + 1]!.step
      const isNextToShortEffort =
        metricType !== 'heartrate' && (isShortEffortStep(step) || isShortEffortStep(nextStep))
      if (isNextToShortEffort) {
        endIdx = locateShortEffortEdge(context, step, nextStep, currentStartIdx, endIdx)
      }
      const searchSeconds = Math.max(
        15,
        Math.min(
          // The steps are in place already, and a longer search follows small changes in an interval
          metricType === 'heartrate' ? 75 : 15,
          Math.round(Math.min(step.durationSeconds, nextStep.durationSeconds) * 0.25)
        )
      )
      const expectedBoundaryTime = times[endIdx] || plannedEndTime
      const startSearchTime = expectedBoundaryTime - searchSeconds
      const endSearchTime = expectedBoundaryTime + searchSeconds
      const minCurrentSeconds = Math.max(20, Math.round(step.durationSeconds * 0.45))
      const minNextSeconds = Math.max(20, Math.round(nextStep.durationSeconds * 0.45))

      let searchStartIdx = currentStartIdx
      while (searchStartIdx < endIdx && (times[searchStartIdx] || 0) < startSearchTime)
        searchStartIdx++
      let searchEndIdx = endIdx
      while (searchEndIdx < times.length - 1 && (times[searchEndIdx] || 0) < endSearchTime)
        searchEndIdx++

      const expectedBoundaryIdx = endIdx
      const scoreAt = (candidateIndex: number) => ({
        ambiguityNote: undefined,
        ...scoreBoundaryCandidate({
          candidateIndex,
          currentStartIdx,
          endLimitIdx: times.length - 1,
          expectedBoundaryIdx,
          values,
          smoothed,
          cadenceValues,
          metricType,
          threshold,
          currentStep: step,
          nextStep
        })
      })
      let best = { index: endIdx, score: -Infinity, ambiguityNote: undefined as string | undefined }
      for (let candidateIndex = searchStartIdx; candidateIndex <= searchEndIdx; candidateIndex++) {
        const currentDuration = (times[candidateIndex] || 0) - (times[currentStartIdx] || 0)
        const nextDuration = (lastTime || 0) - (times[candidateIndex] || 0)
        if (currentDuration < minCurrentSeconds || nextDuration < minNextSeconds) continue
        const candidate = scoreAt(candidateIndex)
        if (candidate.score > best.score) {
          best = {
            index: candidateIndex,
            score: candidate.score,
            ambiguityNote: candidate.ambiguityNote
          }
        }
      }

      if (isNextToShortEffort) {
        best = { index: endIdx, ...scoreAt(endIdx) }
      } else if (refineEdges) {
        const nextEndTime = (times[best.index] ?? plannedEndTime) + nextStep.durationSeconds
        const nextEndIdx = findLastIndexBeforeTime(times, nextEndTime, best.index)
        endIdx =
          refinePlannedEdge(values, best.index + 1, endIdx + 1, currentStartIdx, nextEndIdx) - 1
      } else {
        endIdx = best.index
      }
      ambiguityNote = best.ambiguityNote
      confidence = Math.max(0.35, Math.min(0.99, 0.45 + Math.max(0, best.score) / 4))
    }

    segments.push({ step, start: currentStartIdx, end: endIdx, confidence, ambiguityNote })
    currentStartIdx = Math.min(endIdx + 1, times.length - 1)
  }

  return segments
}

/** Longest stretch, in seconds, at the level of the intervals that shows an attempt at one. */
const ATTEMPT_WINDOW_SEC = 20
/** How much harder than the easy riding next to it an interval has to be, as a share of that. */
const ATTEMPT_MIN_LIFT = 0.06

/**
 * `missing` has the intervals that the recording does not show: no harder than the easy steps
 * next to them, and without even a short attempt. One that was done weaker or shorter than
 * planned stays an interval. Without any effort in the recording to compare with, nothing is
 * missing. `hardEasySteps` counts the easy steps that were placed on an effort, and `isEasyRiding`
 * says that a segment has no sign of one.
 */
function reviewEfforts(
  { times, values, steps, metricType, threshold }: PlannedPlacementContext,
  segments: PlannedSegment[]
): {
  missing: PlannedSegment[]
  hardEasySteps: number
  isEasyRiding: (segment: PlannedSegment) => boolean
} {
  const levels = resolvePlannedLevels(steps)
  const levelOf = ({ step }: PlannedSegment) => levels[steps.indexOf(step)]!
  const means = segments.map(({ start, end }) => computeSegmentAverage(values, start, end) ?? 0)
  const isEasy = (index: number) => segments[index] && segments[index]!.step.type !== 'WORK'

  const easyMeans = means.filter((_, index) => isEasy(index))
  const efforts = segments.flatMap((segment, index) => {
    const easy = [index - 1, index + 1].filter(
      (other) => isEasy(other) && levelOf(segments[other]!) < levelOf(segment)
    )
    if (segment.step.type !== 'WORK' || easy.length === 0) return []
    return [
      { segment, mean: means[index]!, nearby: Math.min(...easy.map((other) => means[other]!)) }
    ]
  })
  const easyLevel = medianOfNumbers(easyMeans)
  const hardest = Math.max(0, ...efforts.map(({ mean }) => mean))
  const contrast = hardest - easyLevel
  if (!(contrast > hardest * ALIGN_MIN_CONTRAST)) {
    return { missing: [], hardEasySteps: 0, isEasyRiding: () => false }
  }
  const middle = easyLevel + contrast / 2
  const hardLevel = medianOfNumbers(
    efforts.filter(({ mean }) => mean >= middle).map(({ mean }) => mean)
  )
  const attemptLevel = (easyLevel + hardLevel) / 2

  const hasAttempt = ({ step, start, end }: PlannedSegment) => {
    const seconds = Math.min(ATTEMPT_WINDOW_SEC, step.durationSeconds / 2)
    let sum = 0
    for (let from = start, to = start; to <= end; to++) {
      sum += values[to] || 0
      while (from < to && times[to]! - times[from + 1]! >= seconds) sum -= values[from++] || 0
      if (times[to]! - times[from]! >= seconds && sum / (to - from + 1) >= attemptLevel) return true
    }
    return false
  }
  const isNoHarderThan = (mean: number, nearby: number) => mean < nearby * (1 + ATTEMPT_MIN_LIFT)
  // Only a step planned as hard can be missed. A steady block ridden as planned can look like the
  // riding next to it, after a brisk warm-up for example
  const plannedEasy = medianOfNumbers(levels.filter((_, index) => steps[index]!.type !== 'WORK'))
  // Above threshold every step is hard, so sprints don't make a threshold block an easy one
  const hardestLevel = Math.max(...levels)
  const thresholdLevel =
    metricType === 'power' && hardestLevel < 5 ? 1 : metricType !== 'heartrate' && threshold
  const plannedMiddle = (plannedEasy + Math.min(hardestLevel, thresholdLevel || Infinity)) / 2
  return {
    missing: efforts
      .filter(
        ({ segment, mean, nearby }) =>
          levelOf(segment) >= plannedMiddle && isNoHarderThan(mean, nearby) && !hasAttempt(segment)
      )
      .map(({ segment }) => segment),
    hardEasySteps: easyMeans.filter((mean) => mean >= attemptLevel).length,
    isEasyRiding: (segment) =>
      isNoHarderThan(means[segments.indexOf(segment)]!, easyLevel) && !hasAttempt(segment)
  }
}

/** Give the samples of `removed` to the easy steps next to it, by their planned lengths. */
function removeSegment(segments: PlannedSegment[], removed: PlannedSegment): PlannedSegment[] {
  const index = segments.findIndex(({ step }) => step === removed.step)
  const { start, end } = segments[index]!
  const before = segments[index - 1]
  const after = segments[index + 1]
  let lastBefore = start - 1
  if (before && before.step.type !== 'WORK') {
    lastBefore = end
    if (after && after.step.type !== 'WORK') {
      const share =
        before.step.durationSeconds / (before.step.durationSeconds + after.step.durationSeconds)
      const cut = before.start + Math.round((after.end - before.start + 1) * share) - 1
      lastBefore = Math.min(end, Math.max(start - 1, cut))
    }
  }
  return segments
    .map((segment) => {
      if (segment === before) return { ...segment, end: lastBefore }
      if (segment === after) return { ...segment, start: lastBefore + 1 }
      return segment
    })
    .filter((_, other) => other !== index)
}

/** The last interval counts up to where it was stopped when at least this share of it was done. */
const LAST_EFFORT_MIN_SHARE = 0.75
/** A shorter easy end, in seconds, changes little and can be the end of any interval. */
const LAST_EFFORT_MIN_REST_SEC = 30
/** How far above the easy riding, as a share of the way up to the effort, a rest can be. */
const LAST_EFFORT_MAX_REST_LEVEL = 1 / 3

/**
 * End the last interval where the athlete stopped it, when that was somewhat earlier than planned
 * and only easy riding followed. Otherwise that riding would lower its average (CW-1584). Earlier
 * intervals keep their planned length, and so does one that only got weaker.
 */
function endLastEffortWhereItStopped(
  { times, values, secondsPerSample }: PlannedPlacementContext,
  segments: PlannedSegment[]
): PlannedSegment[] {
  const index = segments.findLastIndex(({ step }) => step.type === 'WORK')
  const segment = segments[index]
  if (!segment) return segments
  const { start, end, step } = segment
  const meanOf = (from: number, to: number) => computeSegmentAverage(values, from, to) ?? 0

  const required = findLastIndexBeforeTime(
    times,
    times[start]! + step.durationSeconds * LAST_EFFORT_MIN_SHARE,
    start
  )
  if (required >= end) return segments
  const after = segments[index + 1]
  const easy = after ? [after] : segments.filter((other) => other.step.type !== 'WORK')
  if (easy.length === 0) return segments
  const easyLevel = medianOfNumbers(easy.map((other) => meanOf(other.start, other.end)))
  const effortLevel = meanOf(start, required)
  if (effortLevel - easyLevel < effortLevel * ALIGN_MIN_CONTRAST) return segments

  const middle = (effortLevel + easyLevel) / 2
  const window = Math.max(1, Math.round(ATTEMPT_WINDOW_SEC / secondsPerSample))
  const smoothed = smoothData(values.slice(start, end + 1), window)
  const lastHard = start + smoothed.findLastIndex((value) => value >= middle)
  if (lastHard < required) return segments
  const stop = refineStepEdge(values, lastHard + 1, start, end, { direction: -1 }) - 1
  if (stop < required || times[end]! - times[stop]! < LAST_EFFORT_MIN_REST_SEC) return segments

  // Weaker is not stopped, and a planned ramp down ends easier too
  const restLevel = easyLevel + (effortLevel - easyLevel) * LAST_EFFORT_MAX_REST_LEVEL
  if (meanOf(stop + 1, end) > restLevel) return segments

  const rest: PlannedSegment = after
    ? { ...after, start: stop + 1 }
    : {
        // Not a step of the plan, so without an id and a target
        step: {
          id: '',
          type: 'COOLDOWN',
          durationSeconds: times[end]! - times[stop]!,
          metricTarget: null,
          metricUnits: '',
          cadence: null,
          ramp: false
        },
        start: stop + 1,
        end,
        confidence: segment.confidence
      }
  return [
    ...segments.slice(0, index),
    { ...segment, end: stop },
    rest,
    ...segments.slice(index + 2)
  ]
}

/** More time than this, in seconds, after a plan that ends with an interval can be a way home. */
const WAY_HOME_MIN_SEC = 120
/** Riding at up to this share of the hardest part of the recording is easy. */
const WAY_HOME_MAX_EFFORT_SHARE = 0.75

/**
 * Add an easy step to a plan that ends with an interval when the recording goes on with easy
 * riding. The last step takes the rest of the recording, and an interval that long would not be
 * found (CW-1589). Nothing is added when the athlete just went on for longer.
 */
function addWayHome(
  steps: NormalizedPlannedDetectionStep[],
  times: number[],
  values: number[]
): NormalizedPlannedDetectionStep[] {
  const last = steps[steps.length - 1]
  const easySteps = steps.filter(({ type }) => type !== 'WORK')
  if (last?.type !== 'WORK' || easySteps.length === 0) return steps

  const lastTime = times[times.length - 1]!
  const planned = steps.reduce((sum, step) => sum + step.durationSeconds, 0)
  const extra = lastTime - times[0]! - planned
  if (extra < WAY_HOME_MIN_SEC) return steps

  const meanOf = (part: number[]) =>
    part.reduce((sum, value) => sum + (value || 0), 0) / Math.max(1, part.length)
  const samples = Math.round((last.durationSeconds * times.length) / (lastTime - times[0]!))
  const effort = meanOf([...values].sort((a, b) => (b || 0) - (a || 0)).slice(0, samples))
  const meanBetween = (from: number, to: number) =>
    meanOf(values.filter((_, i) => times[i]! > lastTime - from && times[i]! <= lastTime - to))
  // The interval can have ended later than planned. With longer rests the extra time lies between
  // the intervals and the recording ends with one, so its last part is looked at in quarters
  const quarter = WAY_HOME_MIN_SEC / 4
  const isEasyEnd = [
    meanBetween(extra / 2, 0),
    ...[0, 1, 2, 3].map((index) => meanBetween((index + 1) * quarter, index * quarter))
  ].every((mean) => mean < effort * WAY_HOME_MAX_EFFORT_SHARE)
  if (!isEasyEnd) return steps

  const easiest = easySteps.reduce((a, b) =>
    (b.metricTarget ?? Infinity) < (a.metricTarget ?? Infinity) ? b : a
  )
  // Not a step of the plan, so without an id
  return [
    ...steps,
    {
      ...easiest,
      id: '',
      name: undefined,
      type: 'COOLDOWN',
      durationSeconds: extra,
      cadence: null,
      ramp: true
    }
  ]
}

/** Standing around for this long before the first watt can be taken for the start of the plan. */
const LATE_START_MIN_SEC = 60
const START_SAMPLES = 30

/**
 * The recording can run for minutes before the ride starts. That time then takes the place of the
 * warm-up, or even of the first efforts. It only stays out when the plan clearly fits better
 * without it: a power meter that woke up late looks the same, and its silent minutes are part of
 * the workout.
 */
function detectPlannedAfterStart(
  times: number[],
  values: number[],
  metricType: 'power' | 'heartrate' | 'pace',
  threshold?: number,
  plannedSteps?: PlannedStep[],
  smoothed?: number[],
  cadenceValues?: number[],
  hrRefs?: HrZoneRefs
): Interval[] {
  const whole = detectIntervalsFromPlannedSteps(
    times,
    values,
    metricType,
    threshold,
    plannedSteps,
    smoothed,
    cadenceValues,
    hrRefs
  )
  if (metricType !== 'power' || whole.length === 0) return whole
  // One turn of the pedals is no start
  const start = values.findIndex((value, index) => {
    if (!(value > 0)) return false
    const next = values.slice(index, index + START_SAMPLES)
    return next.filter((watts) => watts > 0).length > next.length / 2
  })
  if (start < 1 || times[start]! - times[0]! < LATE_START_MIN_SEC) return whole

  const matchFrom = (from: number) =>
    detectIntervalsFromPlannedSteps(
      times.slice(from),
      values.slice(from),
      metricType,
      threshold,
      plannedSteps,
      smoothed?.slice(from),
      cadenceValues?.slice(from),
      hrRefs,
      true,
      true
    ).map((interval) => ({
      ...interval,
      start_index: interval.start_index + from,
      end_index: interval.end_index + from
    }))
  const ridden = matchFrom(start)
  const best = fitsClearlyBetter(ridden, whole) ? ridden : whole

  // Easy riding before a plan that begins with an effort is no step of the plan
  const steps = flattenPlannedStepsForDetection(plannedSteps, metricType)
  if (steps[0]?.type !== 'WORK') return best
  const firstEffort = findFirstEffort(times, values, start, steps[0].durationSeconds)
  if (firstEffort <= start) return best
  const fromEffort = matchFrom(firstEffort)
  // With one missing, it can be the first, while the power meter was still asleep
  const powers = fromEffort.filter(({ type }) => type === 'WORK').map((i) => i.avg_power ?? 0)
  const isComplete =
    powers.length >= steps.filter(({ type }) => type === 'WORK').length &&
    Math.min(...powers) >= Math.max(...powers) * 0.5
  return isComplete && fitsClearlyBetter(fromEffort, best) ? fromEffort : best
}

/** The sample from `from` on at which power first stays high for `duration` seconds, or -1. */
function findFirstEffort(times: number[], values: number[], from: number, duration: number) {
  const averages: number[] = []
  let sum = 0
  for (let index = from, end = from; index < times.length; index++) {
    while (end < times.length && times[end]! - times[index]! < duration) sum += values[end++] || 0
    if (end === times.length && times[end - 1]! - times[index]! < duration / 2) break
    averages.push(sum / (end - index))
    sum -= values[index] || 0
  }
  const high = averages.reduce((highest, average) => Math.max(highest, average), 0) * 0.75
  const first = averages.findIndex((average) => average >= high)
  if (high === 0 || first < 0) return -1
  // The window that reaches the level can begin on easy riding
  for (let index = from + first; index < times.length; index++) {
    if ((values[index] || 0) >= high) return index
  }
  return -1
}

/** Whether `candidate` keeps every hard effort of `current` in its place and finds more work. */
function fitsClearlyBetter(candidate: Interval[], current: Interval[]): boolean {
  const effortsOf = (intervals: Interval[]) => intervals.filter(({ type }) => type === 'WORK')
  const powerOf = (interval: Interval) => interval.avg_power ?? 0
  const sum = (intervals: Interval[]) => intervals.reduce((total, i) => total + powerOf(i), 0)
  const [found, before] = [effortsOf(candidate), effortsOf(current)]
  if (found.length === 0 || found.length < before.length) return false
  if (before.length === 0) return true

  const hardest = Math.max(...before.map(powerOf))
  const keepsEfforts = before
    .filter((effort) => powerOf(effort) >= hardest * 0.8)
    .every((effort) =>
      found.some((other) => {
        const from = Math.max(effort.start_index, other.start_index)
        const to = Math.min(effort.end_index, other.end_index)
        const longer = Math.max(
          effort.end_index - effort.start_index,
          other.end_index - other.start_index
        )
        return (
          to - from >= longer * 0.8 &&
          (powerOf(other) > powerOf(effort) * 1.02 ||
            (Math.abs(other.start_time - effort.start_time) <= 15 &&
              Math.abs(other.end_time - effort.end_time) <= 15))
        )
      })
    )
  return (
    keepsEfforts &&
    sum(found) > sum(before) * 1.02 &&
    // More intervals on easy riding are no gain
    sum(found) / found.length >= (sum(before) / before.length) * 0.97
  )
}

function detectIntervalsFromPlannedSteps(
  times: number[],
  values: number[],
  metricType: 'power' | 'heartrate' | 'pace',
  threshold?: number,
  plannedSteps?: PlannedStep[],
  smoothedValues?: number[],
  cadenceValues?: number[],
  hrRefs?: HrZoneRefs,
  canHaveWayHome = true,
  /** The warm-up can be far shorter than planned. */
  firstStepCanBeCut = false
): Interval[] {
  const planned = flattenPlannedStepsForDetection(plannedSteps, metricType)
  if (planned.length < 2) return []

  const firstTime = times[0]
  const lastTime = times[times.length - 1]
  if (firstTime === undefined || lastTime === undefined || lastTime <= firstTime) return []

  const recorded = toRecordedClock(times)
  const pauses: RecordingPause[] = []
  if (recorded !== times) {
    for (let index = 1; index < times.length; index++) {
      const seconds = times[index]! - times[index - 1]! - (recorded[index]! - recorded[index - 1]!)
      if (seconds > 0) pauses.push({ index, seconds })
    }
  }

  const smoothed = smoothedValues || smoothData(values, 10)
  // Heart rate follows an effort with a delay, which would move every step
  const canPlaceSteps = metricType !== 'heartrate'
  const flattened =
    canPlaceSteps && canHaveWayHome ? addWayHome(planned, recorded, smoothed) : planned
  const shortestWork = Math.min(
    ...flattened.filter(isShortEffortStep).map(({ durationSeconds }) => durationSeconds)
  )
  const secondsPerSample = medianOfNumbers(sampleCoverageSeconds(times)) || 1
  // A smoothing window longer than the efforts would hide them
  const placing =
    canPlaceSteps && Number.isFinite(shortestWork)
      ? smoothData(values, Math.round(shortestWork / 2 / secondsPerSample))
      : smoothed

  const context: PlannedPlacementContext = {
    times: recorded,
    values,
    smoothed,
    metricType,
    threshold,
    cadenceValues,
    refineEdges: Boolean(smoothedValues),
    secondsPerSample,
    steps: flattened
  }
  const planEndTimes = resolveEndTimesAroundPauses(
    times,
    recorded,
    placing,
    flattened,
    firstStepCanBeCut
  )
  let segments: PlannedSegment[]
  if (canPlaceSteps) {
    const endTimes = alignPlannedStepEndTimes(recorded, placing, flattened, planEndTimes, pauses)
    segments = locatePlannedSegments(context, endTimes)
    const review = reviewEfforts(context, segments)
    let absent = review.missing
    // With this many missing, the aligned steps were placed on easy riding too
    if (absent.length > ALIGN_MAX_MISSING) {
      segments = locatePlannedSegments(context, planEndTimes)
      absent = reviewEfforts(context, segments).missing
    }
    // Forcing a missing interval in can have moved its neighbours, or taken the place of one.
    // With more missing than can be looked for, a new alignment would leave out the wrong ones
    if (absent.length <= ALIGN_MAX_MISSING && (absent.length > 0 || review.hardEasySteps > 0)) {
      const realigned = alignPlannedStepEndTimes(
        recorded,
        placing,
        flattened,
        endTimes,
        pauses,
        Math.max(1, absent.length),
        planEndTimes
      )
      if (realigned) {
        const candidate = locatePlannedSegments(context, realigned.endTimes, realigned.missing)
        const candidateReview = reviewEfforts(context, candidate)
        const countEfforts = (found: PlannedSegment[], without: PlannedSegment[]) =>
          found.filter(({ step }) => step.type === 'WORK').length - without.length
        // It must not cost an interval that was found before, such as a weak one
        const keepsEfforts =
          countEfforts(candidate, candidateReview.missing) >= countEfforts(segments, absent)
        const freesEffort =
          candidateReview.hardEasySteps < review.hardEasySteps &&
          [...realigned.missing].every((missing) =>
            [missing - 1, missing + 1].every((index) => {
              const nearby = candidate.find(({ step }) => step === flattened[index])
              return nearby && candidateReview.isEasyRiding(nearby)
            })
          )
        if (keepsEfforts || freesEffort) {
          segments = candidate
          absent = candidateReview.missing
        }
      }
    }
    segments = endLastEffortWhereItStopped(context, absent.reduce(removeSegment, segments))
  } else {
    segments = locatePlannedSegments(context, planEndTimes)
  }

  if (flattened !== planned) {
    const lastEffort = segments.find(({ step }) => step === planned[planned.length - 1])
    const wayHome = segments[segments.length - 1]!
    const meanOf = ({ start, end }: PlannedSegment) =>
      computeSegmentAverage(values, start, end) ?? 0
    // A steady ride over hills or with a tired end that went on for longer has no way home
    if (!lastEffort || meanOf(wayHome) >= meanOf(lastEffort) * WAY_HOME_MAX_EFFORT_SHARE) {
      return detectIntervalsFromPlannedSteps(
        times,
        values,
        metricType,
        threshold,
        plannedSteps,
        smoothedValues,
        cadenceValues,
        hrRefs,
        false,
        firstStepCanBeCut
      )
    }
  }

  return segments
    .map(({ step, start, end, confidence, ambiguityNote }) => {
      const interval = createIntervalObj(
        times,
        values,
        start,
        end,
        step.type,
        threshold,
        metricType,
        cadenceValues,
        hrRefs
      )
      // A pause is not part of the effort that the plan asked for. A recovery can have been spent
      // in one
      if (recorded !== times) {
        delete interval.moving_duration
        const onRecord = recorded[end]! - recorded[start]!
        // The samples of a step as long as planned are one spacing less apart than its length
        // Up to the next sample, as the pause can come right after the step
        const elapsed = (times[end + 1] ?? times[end]! + secondsPerSample) - times[start]!
        interval.duration =
          step.type === 'WORK'
            ? onRecord
            : Math.max(onRecord, Math.min(elapsed, step.durationSeconds) - secondsPerSample)
      }
      interval.label = step.name
      interval.planned_step_id = step.id || undefined
      interval.match_score = Math.max(
        0,
        Math.min(
          1,
          Math.min(interval.duration, step.durationSeconds) /
            Math.max(interval.duration, step.durationSeconds)
        )
      )
      interval.classification_confidence = confidence
      interval.detection_confidence = confidence
      if (ambiguityNote) interval.ambiguity_note = ambiguityNote
      return interval
    })
    .filter((interval) => interval.duration > 0)
}

export {
  MIN_PAUSE_GAP_SEC,
  averageByTime,
  estimatePauseGapSeconds,
  sampleClock,
  sampleCoverageSeconds
}

/** The index at which the second half of the recorded time starts. */
export function halfTimeIndex(seconds: number[]): number {
  const half = seconds.reduce((sum, value) => sum + value, 0) / 2
  let elapsed = 0
  for (let i = 0; i < seconds.length; i++) {
    if (elapsed + seconds[i]! / 2 >= half) return i
    elapsed += seconds[i]!
  }
  return seconds.length
}

export interface BestWindow {
  average: number
  startTime: number
  endTime: number
  startIndex: number
  endIndex: number
}

/** Flat typed-array representation of contiguous timeline segments, avoiding per-sample JS objects. */
interface FlatSegmentBuffer {
  from: Float64Array
  to: Float64Array
  value: Float64Array
  read: Uint8Array
  index: Int32Array
  /** Prefix sums of `value * readSeconds` within each block (reset per block). */
  sums: Float64Array
  /** Prefix sums of `readSeconds` within each block (reset per block). */
  reads: Float64Array
}

interface SegmentBlockRange {
  /** Inclusive start index in the flat segment arrays. */
  start: number
  /** Exclusive end index in the flat segment arrays. */
  end: number
  /** Offset into `sums` / `reads` for this block's prefix arrays (length = end - start + 1). */
  prefixOffset: number
}

function bestWindowInBlock(
  buf: FlatSegmentBuffer,
  range: SegmentBlockRange,
  duration: number,
  best: BestWindow | null
): BestWindow | null {
  const segCount = range.end - range.start
  if (segCount <= 0) return best

  const { from, to, value, read, index, sums, reads } = buf
  const offset = range.start
  const pOff = range.prefixOffset
  const blockStart = from[offset]!
  const blockEnd = to[range.end - 1]!
  if (blockEnd - blockStart < duration) return best

  const minReadSeconds = duration * 0.9
  let bestAvg = best ? best.average : -Infinity
  let bestStartTime = best ? best.startTime : Infinity
  let bestEndTime = best ? best.endTime : 0
  let bestStartIndex = best ? best.startIndex : 0
  let bestEndIndex = best ? best.endIndex : 0
  let hasBest = best !== null

  // The average is highest when one edge of the window lies on a sample boundary, so it is
  // enough to try windows that start where a segment starts or end where one ends.
  for (let align = 0; align < 2; align++) {
    const alignEnd = align === 1
    let first = 0
    let last = 0
    for (let s = 0; s < segCount; s++) {
      const segPos = offset + s
      const start = alignEnd ? to[segPos]! - duration : from[segPos]!
      const end = start + duration
      if (start < blockStart || end > blockEnd) continue
      while (to[offset + first]! <= start) first++
      while (to[offset + last]! < end) last++

      const firstSeg = offset + first
      const lastSeg = offset + last
      const startSec = read[firstSeg] ? start - from[firstSeg]! : 0
      const endSec = read[lastSeg] ? end - from[lastSeg]! : 0
      const startRead = reads[pOff + first]! + startSec
      const endRead = reads[pOff + last]! + endSec
      const readSeconds = endRead - startRead
      // A window that is mostly gap says nothing about the effort.
      if (readSeconds < minReadSeconds) continue

      const startSum = sums[pOff + first]! + value[firstSeg]! * startSec
      const endSum = sums[pOff + last]! + value[lastSeg]! * endSec
      const average = (endSum - startSum) / readSeconds
      if (
        hasBest &&
        (average < bestAvg - 1e-9 || (average <= bestAvg + 1e-9 && start >= bestStartTime))
      ) {
        continue
      }
      hasBest = true
      bestAvg = average
      bestStartTime = start
      bestEndTime = end
      bestStartIndex = index[firstSeg]!
      bestEndIndex = index[lastSeg]!
    }
  }

  return hasBest
    ? {
        average: bestAvg,
        startTime: bestStartTime,
        endTime: bestEndTime,
        startIndex: bestStartIndex,
        endIndex: bestEndIndex
      }
    : null
}

/**
 * The highest time-weighted average over an elapsed window of exactly each duration, `null` when
 * the recording never covers it. This is the one definition of a best effort.
 *
 * A sample covers the time since the previous one; the first sample, and the one that ends a
 * pause, cover one normal step. The rest of a pause is 0 (`pauses: 'zero'`, power), or ends the
 * stretch a window may lie in (`'break'`, values that are unknown while stopped).
 *
 * Without a usable clock each sample is taken as one second.
 */
export function findBestWindows(
  recordingTimes: number[] | null | undefined,
  values: number[],
  durations: readonly number[],
  options: { pauses: 'zero' | 'break'; isReading?: (value: number) => boolean }
): (BestWindow | null)[] {
  const n = values.length
  if (n === 0) return durations.map(() => null)

  // The recorder can run on after the sensor stops. Only its matching timestamps describe the effort.
  const times =
    recordingTimes && recordingTimes.length > n ? recordingTimes.slice(0, n) : recordingTimes
  const hasClock = Array.isArray(times) && times.length === n && hasUsableClock(times)
  const step = hasClock ? sampleCadenceSeconds(times) || 1 : 1
  const pauseAfter = hasClock ? estimatePauseGapSeconds(times) : MIN_PAUSE_GAP_SEC

  // Worst-case segments: 1 per sample + at most 1 pause-zero segment between consecutive samples.
  let capacity = Math.max(n, 16)
  let from = new Float64Array(capacity)
  let to = new Float64Array(capacity)
  let segValue = new Float64Array(capacity)
  let segRead = new Uint8Array(capacity)
  let segIndex = new Int32Array(capacity)
  let segLen = 0

  const ensureCapacity = (needed: number) => {
    if (needed <= capacity) return
    const nextCap = Math.max(capacity * 2, needed)
    const growF64 = (src: Float64Array) => {
      const dst = new Float64Array(nextCap)
      dst.set(src)
      return dst
    }
    const growU8 = (src: Uint8Array) => {
      const dst = new Uint8Array(nextCap)
      dst.set(src)
      return dst
    }
    const growI32 = (src: Int32Array) => {
      const dst = new Int32Array(nextCap)
      dst.set(src)
      return dst
    }
    from = growF64(from)
    to = growF64(to)
    segValue = growF64(segValue)
    segRead = growU8(segRead)
    segIndex = growI32(segIndex)
    capacity = nextCap
  }

  const blocks: SegmentBlockRange[] = []
  let blockStartIdx = 0
  let previous: number | null = null
  let firstTime = 0
  const isReading = options.isReading
  const pausesZero = options.pauses === 'zero'

  for (let i = 0; i < n; i++) {
    const time = hasClock ? times[i]! : i
    if (!Number.isFinite(time) || (previous !== null && time <= previous)) continue
    const raw = values[i]
    const val = Number.isFinite(raw) ? raw! : 0
    const isRead = isReading ? (isReading(val) ? 1 : 0) : 1

    let segFrom = previous ?? time - step
    if (previous === null) {
      firstTime = time
    } else if (time - previous > pauseAfter) {
      segFrom = time - step
      if (pausesZero) {
        ensureCapacity(segLen + 2)
        from[segLen] = previous
        to[segLen] = segFrom
        segValue[segLen] = 0
        segRead[segLen] = 1
        segIndex[segLen] = i
        segLen++
      } else {
        if (segLen > blockStartIdx) {
          blocks.push({ start: blockStartIdx, end: segLen, prefixOffset: 0 })
        }
        blockStartIdx = segLen
      }
    }

    ensureCapacity(segLen + 1)
    from[segLen] = segFrom
    to[segLen] = time
    segValue[segLen] = val
    segRead[segLen] = isRead
    segIndex[segLen] = i
    segLen++
    previous = time
  }
  if (segLen > blockStartIdx) {
    blocks.push({ start: blockStartIdx, end: segLen, prefixOffset: 0 })
  }

  // Precompute prefix sums once per block and reuse them across every requested duration.
  const totalPrefixLen = segLen + blocks.length
  const sums = new Float64Array(totalPrefixLen)
  const reads = new Float64Array(totalPrefixLen)
  let pCursor = 0
  for (const range of blocks) {
    range.prefixOffset = pCursor
    sums[pCursor] = 0
    reads[pCursor] = 0
    for (let pos = range.start; pos < range.end; pos++) {
      const sec = segRead[pos] ? to[pos]! - from[pos]! : 0
      sums[pCursor + 1] = sums[pCursor]! + segValue[pos]! * sec
      reads[pCursor + 1] = reads[pCursor]! + sec
      pCursor++
    }
    pCursor++
  }

  const buf: FlatSegmentBuffer = {
    from,
    to,
    value: segValue,
    read: segRead,
    index: segIndex,
    sums,
    reads
  }

  return durations.map((duration) => {
    let best: BestWindow | null = null
    for (const range of blocks) best = bestWindowInBlock(buf, range, duration, best)
    if (!best) return null
    const startTime = Math.max(firstTime, best.startTime)
    return { ...best, startTime }
  })
}

/**
 * Elapsed time, in seconds, that the sample at `index` represents when
 * averaging over time. A recorded sample describes the interval since the
 * previous sample, so its weight is that gap.
 *
 * Returns 0 for the first sample (it is the left boundary of a range and covers
 * no time), for missing/non-monotonic timestamps, and for gaps that exceed
 * `pauseGapSeconds` — those are recording pauses, and the value recorded when
 * the athlete started again says nothing about the time they were stopped.
 */
export function sampleWeightSeconds(
  times: number[],
  index: number,
  pauseGapSeconds: number = MIN_PAUSE_GAP_SEC
): number {
  if (index <= 0) return 0
  const current = times[index]
  const previous = times[index - 1]
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return 0
  const delta = (current as number) - (previous as number)
  if (!(delta > 0) || delta > pauseGapSeconds) return 0
  return delta
}

/**
 * Time-weighted mean of `values` over the inclusive sample range
 * [`startIndex`, `endIndex`].
 *
 * Each sample is weighted by the time it covers instead of counting as one
 * sample, so streams recorded at anything other than a steady 1Hz — or with
 * recording pauses in them — average correctly. `startIndex` is the boundary of
 * the range and contributes no weight; time inside a recording pause is
 * excluded entirely rather than attributed to the value that follows it.
 *
 * Returns `null` when the range covers no elapsed time.
 */
export function timeWeightedMean(
  times: number[],
  values: number[],
  startIndex = 0,
  endIndex = values.length - 1
): number | null {
  const pauseGapSeconds = estimatePauseGapSeconds(times)
  let weightedSum = 0
  let totalSeconds = 0

  for (let i = Math.max(1, startIndex + 1); i <= endIndex; i++) {
    const weight = sampleWeightSeconds(times, i, pauseGapSeconds)
    if (weight <= 0) continue
    const value = values[i]
    weightedSum += (Number.isFinite(value) ? (value as number) : 0) * weight
    totalSeconds += weight
  }

  return totalSeconds > 0 ? weightedSum / totalSeconds : null
}

/** One duration bucket `findPeakEfforts` searches for. */
export interface PeakDuration {
  sec: number
  label: string
}

/**
 * The standard duration buckets every peak consumer shares.
 *
 * This list is load-bearing well beyond the peaks themselves: `pbDetectionService`
 * mints a `POWER_<LABEL>` personal-best type from every entry, and both intervals
 * endpoints return the buckets verbatim as rows in the UI peaks table. Adding a
 * bucket here therefore invents a new PB type and a new UI row for every athlete.
 * A caller that needs an off-list duration for its own maths should pass it via
 * `findPeakEfforts`' `durations` argument instead of extending this list.
 */
export const DEFAULT_PEAK_DURATIONS: readonly PeakDuration[] = [
  { sec: 5, label: '5s' },
  { sec: 30, label: '30s' },
  { sec: 60, label: '1m' },
  { sec: 300, label: '5m' },
  { sec: 600, label: '10m' },
  { sec: 1200, label: '20m' },
  { sec: 3600, label: '60m' }
]

/**
 * Find peak efforts for standard durations (1min, 5min, 20min, etc.).
 *
 * `durations` defaults to {@link DEFAULT_PEAK_DURATIONS}. Pass an explicit list
 * only when the caller consumes the result itself — anything handed to the PB
 * detector or to the intervals endpoints must keep the default buckets.
 */
export function findPeakEfforts(
  times: number[],
  values: number[],
  metric: 'power' | 'heartrate' | 'pace',
  durations: readonly PeakDuration[] = DEFAULT_PEAK_DURATIONS
): PeakEffort[] {
  if (!values || values.length === 0) return []
  if (!times || times.length < 2) return []

  const windows = findBestWindows(
    times,
    metric === 'power'
      ? powerForBestEfforts(values)
      : metric === 'heartrate'
        ? replaceImplausibleHeartRate(values)
        : values,
    durations.map((duration) => duration.sec),
    metric === 'power'
      ? { pauses: 'zero' }
      : // A heart rate of 0 is a sensor gap, not a value.
        {
          pauses: 'break',
          isReading: metric === 'heartrate' ? (value) => value > 0 : undefined
        }
  )

  return durations.flatMap((duration, position) => {
    const best = windows[position]
    if (!best) return []
    return {
      duration: duration.sec,
      duration_label: duration.label,
      start_time: best.startTime,
      end_time: best.endTime,
      // Pace is a velocity in m/s (typically 2-6), so whole-number rounding
      // would destroy the curve. Watts and bpm stay integers.
      value: metric === 'pace' ? Math.round(best.average * 100) / 100 : Math.round(best.average),
      metric
    }
  })
}

// --- Helper Functions ---

/**
 * Centred moving average — the smoothed value at `i` is the mean of a window
 * whose centre of mass is `i` itself, so a smoothed edge sits where the real
 * edge sits.
 *
 * This used to take `[i - floor(w/2) .. i + ceil(w/2) - 1]`. For the `w = 10`
 * both call sites use, that is `[i-5 .. i+4]`: ten samples centred on `i - 0.5`.
 * Half a sample of lag is small, but it is a lag in one direction only, so it
 * moved every detected rising edge early and every falling edge late — and the
 * detector runs on this signal, so the shift lands directly in rep boundaries
 * and therefore in every per-rep statistic (CW-432).
 *
 * Even/odd `windowSize` (CW-432 acceptance criterion): the window is always
 * `[i - half .. i + half]` inclusive with `half = floor(windowSize / 2)`, i.e.
 * `2 * half + 1` samples. An ODD window is therefore exactly `windowSize`
 * samples wide, as asked. An EVEN window cannot be centred on an integer index
 * at its requested width — any 10-sample window is centred on a half-sample —
 * so it is widened by one to 11. Widening rather than narrowing keeps at least
 * the smoothing strength the caller asked for; the alternative (dropping to 9)
 * would quietly under-smooth. Callers that need an exact width should pass an
 * odd one.
 *
 * Near the array ends the window is clipped to the available data, so the first
 * and last `half` outputs are means of fewer samples. That is unchanged, and is
 * the standard trade for not inventing data outside the stream.
 */
export function smoothData(data: number[], windowSize: number): number[] {
  const n = data.length
  if (n === 0) return []
  const half = Math.floor(windowSize / 2)
  const prefix = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) {
    prefix[i + 1] = prefix[i]! + (data[i] || 0)
  }
  const result = new Array<number>(n)
  for (let i = 0; i < n; i++) {
    const start = i > half ? i - half : 0
    const end = i + half + 1 < n ? i + half + 1 : n
    result[i] = (prefix[end]! - prefix[start]!) / (end - start)
  }
  return result
}

function calculateBaseline(data: number[]): number {
  // Simple baseline: Median or Mean of non-zero values
  const nonZeros = data.filter((v) => v > 0).sort((a, b) => a - b)
  if (nonZeros.length === 0) return 0
  const median = nonZeros[Math.floor(nonZeros.length / 2)]
  return median !== undefined ? median : 0
}

/**
 * Zone number from a zone definition list: "Z2 Endurance" -> 2. HR zones split
 * the top zone into Z5a/Z5b/Z5c, which all collapse to 5. Returns `undefined`
 * for an empty zone list or a value outside every band.
 */
function resolveZoneNumber(value: number, zones: Zone[]): number | undefined {
  const zone = identifyZone(value, zones)
  if (!zone) return undefined
  const match = zone.name.match(/^Z(\d+)/)
  if (!match || !match[1]) return undefined
  return parseInt(match[1])
}

/**
 * Build one segment over the INCLUSIVE sample range [`startIdx`, `endIdx`] —
 * see the boundary convention on `detectIntervals`. Every average here is taken
 * over `slice(startIdx, endIdx + 1)`, so both callers must hand in the segment's
 * own last sample and never the first sample of the block that follows it.
 *
 * `duration` is the elapsed span between those two samples. It deliberately does
 * not reach out to the next block's timestamp: adjacent segments are disjoint,
 * so the second between them is claimed by exactly one of them.
 */
/** How long the recording was paused between two samples. */
function getPausedSeconds(times: number[], startIdx: number, endIdx: number): number {
  const gaps: number[] = []
  for (let i = startIdx + 1; i <= endIdx; i++) {
    const gap = times[i]! - times[i - 1]!
    if (gap > MIN_PAUSE_GAP_SEC) gaps.push(gap)
  }
  if (gaps.length === 0) return 0
  const pauseGap = estimatePauseGapSeconds(times)
  const cadence = sampleCadenceSeconds(times)
  return gaps.reduce((sum, gap) => (gap > pauseGap ? sum + gap - cadence : sum), 0)
}

const coverageOf = new WeakMap<number[], number[]>()

/** Kept per recording, because every interval of it asks for the same. */
function cachedCoverageSeconds(times: number[]): number[] {
  let seconds = coverageOf.get(times)
  if (!seconds) coverageOf.set(times, (seconds = sampleCoverageSeconds(times)))
  return seconds
}

function createIntervalObj(
  times: number[],
  values: number[],
  startIdx: number,
  endIdx: number,
  type: Interval['type'],
  threshold?: number,
  metricType?: 'power' | 'heartrate' | 'pace',
  cadenceValues?: number[],
  hrRefs?: HrZoneRefs
): Interval {
  const end = Math.min(endIdx, values.length - 1)
  const seconds = cachedCoverageSeconds(times)
  let sum = 0
  let count = 0
  let max = -Infinity
  const isHeartRate = metricType === 'heartrate'
  for (let i = Math.max(0, startIdx); i <= end; i++) {
    const raw = values[i]
    // A heart rate of 0 means the sensor sent no reading
    if (isHeartRate && !(raw! > 0)) continue
    const v = raw || 0
    const weight = seconds[i] ?? 0
    sum += v * weight
    if (v > max) max = v
    count += weight
  }
  const isMeasured = count > 0
  // Repeated timestamps cover no time
  const avg = isMeasured ? sum / count : 0

  let avgCadence: number | undefined
  if (cadenceValues) {
    const cadEnd = Math.min(endIdx, cadenceValues.length - 1)
    let cadSum = 0
    let cadCount = 0
    for (let i = Math.max(0, startIdx); i <= cadEnd; i++) {
      const value = cadenceValues[i]
      if (Number.isFinite(value)) {
        cadSum += value! * (seconds[i] ?? 0)
        cadCount += seconds[i] ?? 0
      }
    }
    if (cadCount > 0) avgCadence = cadSum / cadCount
  }

  let intensity_zone: number | undefined

  if (metricType === 'power' && threshold) {
    // `threshold` is the athlete's FTP here, which IS the power zone reference.
    intensity_zone = resolveZoneNumber(avg, calculatePowerZones(threshold))
  } else if (metricType === 'heartrate' && isMeasured) {
    // HR zones do NOT come from `threshold`: for heartrate that argument is the
    // final work bar in bpm (CW-383), a segmentation bar rather than a zone
    // reference. Zones come from the athlete's profile LTHR/max HR, handed in
    // separately as `hrRefs`. With neither available `calculateHrZones` returns
    // an empty list and the zone stays undefined - the work bar is never used
    // as a stand-in for LTHR (CW-400).
    const zones = calculateHrZones(hrRefs?.lthr ?? null, hrRefs?.maxHr ?? null)
    if (zones.length > 0) intensity_zone = resolveZoneNumber(avg, zones)
  }

  const startTimeValue = times[startIdx] || 0
  const endTimeValue = times[endIdx] || 0
  const pausedSeconds = getPausedSeconds(times, startIdx, endIdx)

  return {
    start_index: startIdx,
    end_index: endIdx,
    start_time: startTimeValue,
    end_time: endTimeValue,
    duration: endTimeValue - startTimeValue,
    ...(pausedSeconds > 0
      ? { moving_duration: endTimeValue - startTimeValue - pausedSeconds }
      : {}),
    ...(metricType === 'power' ? { avg_power: avg, max_power: max } : {}),
    ...(metricType === 'heartrate' && isMeasured ? { avg_heartrate: avg, max_heartrate: max } : {}),
    ...(metricType === 'pace' ? { avg_pace: avg } : {}),
    ...(avgCadence !== undefined
      ? {
          avg_cadence: avgCadence,
          cadence_start: cadenceValues?.[startIdx],
          cadence_end: cadenceValues?.[endIdx]
        }
      : {}),
    type,
    intensity_zone
    // Add generic average based on what 'values' represents?
    // In real implementation, we'd pass all streams to calculate all averages
  }
}

/**
 * Calculate basic heart rate recovery (HRR)
 * Looks for the biggest drop in HR over 60s after peak effort
 */
export function calculateHeartRateRecovery(
  times: number[],
  recordedHr: number[]
): { peakHr: number; peakTime: number; recoveryHr: number; drops: number } | null {
  if (!recordedHr || recordedHr.length === 0) return null
  const hrValues = replaceImplausibleHeartRate(recordedHr)

  // Find max HR index
  let maxHr = -Infinity
  let maxIdx = -1

  for (let i = 0; i < hrValues.length; i++) {
    const val = hrValues[i]
    if (val !== undefined && val > maxHr) {
      maxHr = val
      maxIdx = i
    }
  }

  if (maxIdx === -1) return null

  const peakTime = times[maxIdx]
  if (peakTime === undefined) return null

  const recoveryHr = heartRateAfter(times, hrValues, maxIdx, 60, estimatePauseGapSeconds(times))
  if (recoveryHr === null) return null
  return { peakHr: maxHr, peakTime, recoveryHr, drops: maxHr - recoveryHr }
}

/**
 * The reading closest to `offset` seconds after a sample. Null when there is none near that time,
 * or when the recording paused in between.
 */
function heartRateAfter(
  times: number[],
  hrValues: number[],
  fromIndex: number,
  offset: number,
  pauseAfter: number
): number | null {
  const target = times[fromIndex]! + offset
  const tolerance = Math.min(10, offset / 4)
  let closest: number | null = null
  let distance = Infinity

  for (let i = fromIndex + 1; i < times.length; i++) {
    const time = times[i]!
    if (time > target + tolerance || time - times[i - 1]! > pauseAfter) break
    // 0 means the sensor sent no reading
    if (!(hrValues[i]! > 0) || time < target - tolerance) continue
    if (Math.abs(time - target) < distance) {
      distance = Math.abs(time - target)
      closest = hrValues[i]!
    }
  }
  return closest
}

/** How long the heart rate takes to settle, in minutes. Decoupling is measured after it. */
export function decouplingWarmupMinutes(
  sportSettings: { warmupTime?: number | null } | null | undefined
): number {
  return Math.min(15, Math.max(10, Number(sportSettings?.warmupTime || 10)))
}

/**
 * Calculate Aerobic Decoupling (Pw:HR)
 * Measures aerobic endurance by comparing Efficiency Factor (Power/HR)
 * in the first half vs second half of the data. For a whole workout, `skipSeconds` leaves out its
 * warm-up. With speed instead of power, `workAbove` is the speed of standing still.
 */
export function calculateAerobicDecoupling(
  times: number[],
  powerValues: number[],
  hrValues: number[],
  { skipSeconds = 0, workAbove = 10 }: { skipSeconds?: number; workAbove?: number } = {}
): number | null {
  if (!powerValues || !hrValues || powerValues.length !== hrValues.length) return null

  const covered =
    times?.length === powerValues.length ? sampleCoverageSeconds(times) : powerValues.map(() => 1)
  const total = (seconds: number[]) => seconds.reduce((sum, value) => sum + value, 0)
  // Need at least 10 minutes of data
  if (total(covered) < 600) return null

  // Filter out zeros and non-moving time (simplification: just zeros in power/hr)
  const power: number[] = []
  const hr: number[] = []
  const seconds: number[] = []
  const start = (times?.[0] ?? 0) + skipSeconds
  for (let i = 0; i < powerValues.length; i++) {
    if (skipSeconds > 0 && (times?.[i] ?? i) < start) continue
    const p = powerValues[i]
    const h = hrValues[i]
    if (p !== undefined && h !== undefined && p > workAbove && h > 40) {
      power.push(p)
      hr.push(h)
      seconds.push(covered[i]!)
    }
  }

  if (total(seconds) < 300) return null

  const half = halfTimeIndex(seconds)

  // Calculate Efficiency Factor (EF) = AvgPower / AvgHR
  const getEF = (from: number, to?: number) => {
    const weights = seconds.slice(from, to)
    const avgP = averageByTime(power.slice(from, to), weights)
    const avgH = averageByTime(hr.slice(from, to), weights)
    return avgP && avgH ? avgP / avgH : 0
  }

  const ef1 = getEF(0, half)
  const ef2 = getEF(half)

  if (ef1 === 0) return null

  // Decoupling = (EF1 - EF2) / EF1
  // Positive value means EF dropped (HR rose for same power, or Power dropped for same HR)
  return (ef1 - ef2) / ef1
}

/**
 * Calculate Coasting Statistics
 * Measures time spent not pedaling while moving. Time in which the power meter was off, null in
 * `powerValues`, only counts while the cadence shows pedalling.
 */
export function calculateCoastingStats(
  times: number[],
  powerValues: (number | null)[],
  cadenceValues: number[],
  velocityValues?: number[],
  /** For a segment, in which a cadence sensor can read nothing but zeros. */
  hasCadence = cadenceValues?.some((value) => value > 0)
): { totalTime: number; percentTime: number; eventCount: number } {
  const length = powerValues?.length || (hasCadence ? cadenceValues.length : 0)
  if (length === 0) {
    return { totalTime: 0, percentTime: 0, eventCount: 0 }
  }

  const covered = sampleCoverageSeconds(times)
  const pauseAfter = estimatePauseGapSeconds(times)
  const hasVelocity = velocityValues && velocityValues.length > 0

  let coastingTime = 0
  let recordedTime = 0
  let coastingEvents = 0
  let inCoasting = false

  // Thresholds
  const minPower = 10
  const minCadence = 20
  const minVelocity = 2.0 // m/s (~7.2 km/h) - ensuring we are moving, not stopped

  for (let i = 0; i < length; i++) {
    const p = powerValues?.[i]
    const c = hasCadence ? cadenceValues[i] : undefined
    const v = hasVelocity ? velocityValues[i] : 5 // Assume moving if no velocity stream
    const seconds = covered[i] ?? 0
    // Zero cadence tells nothing here, because it often comes from the same meter
    if (p === null && !(c !== undefined && c > minCadence)) {
      inCoasting = false
      continue
    }
    recordedTime += seconds
    if (i > 0 && times[i]! - times[i - 1]! > pauseAfter) inCoasting = false

    if (v === undefined || v === null) continue
    // Cadence tells best whether the rider pedals; without it, power has to do.
    const reading = c ?? p
    if (reading === undefined || reading === null) continue
    const isPedaling = c !== undefined && c !== null ? c > minCadence : reading > minPower

    if (v > minVelocity && !isPedaling) {
      coastingTime += seconds

      if (!inCoasting) {
        inCoasting = true
        coastingEvents++
      }
    } else {
      inCoasting = false
    }
  }

  return {
    totalTime: Math.round(coastingTime),
    percentTime: recordedTime > 0 ? (coastingTime / recordedTime) * 100 : 0,
    eventCount: coastingEvents
  }
}

export interface Surge {
  start_time: number
  duration: number
  avg_power: number
  max_power: number
  /** Average power in the 60 s after the surge, null when the recording does not cover them. */
  cost_avg_power: number | null
}

/**
 * Detect "Matches" (Surges) and their cost
 * Identifies efforts > threshold (e.g. 120% FTP) and analyzes subsequent fade.
 */
export function detectSurgesAndFades(
  times: number[],
  powerValues: (number | null)[],
  ftp: number
): Surge[] {
  if (!powerValues || !ftp || ftp === 0) return []

  const surgeThreshold = ftp * 1.2 // 120% FTP
  const minSurgeDuration = 10 // seconds
  const recoveryWindow = 60 // seconds to analyze after surge

  const { seconds, pauses } =
    times.length === powerValues.length ? sampleClock(times) : sampleClock(powerValues.map(() => 0))
  const surges: Surge[] = []
  let startIndex = -1

  const averageAfter = (endIndex: number): number | null => {
    let elapsed = 0
    let covered = 0
    let sum = 0
    for (let i = endIndex + 1; i < powerValues.length && elapsed < recoveryWindow; i++) {
      elapsed += pauses[i]!
      const weight = Math.min(seconds[i]!, recoveryWindow - elapsed)
      if (weight <= 0) continue
      elapsed += weight
      // The power meter was off
      if (powerValues[i] === null) continue
      covered += weight
      sum += (powerValues[i] || 0) * weight
    }
    return covered >= recoveryWindow * 0.9 ? Math.round(sum / covered) : null
  }

  const endSurge = (endIndex: number) => {
    if (startIndex < 0) return
    let duration = 0
    let sum = 0
    let max = 0
    for (let i = startIndex; i <= endIndex; i++) {
      duration += seconds[i]!
      sum += powerValues[i]! * seconds[i]!
      max = Math.max(max, powerValues[i]!)
    }
    if (duration >= minSurgeDuration) {
      surges.push({
        start_time: times[startIndex] ?? startIndex,
        duration: Math.round(duration),
        avg_power: Math.round(sum / duration),
        max_power: Math.round(max),
        cost_avg_power: averageAfter(endIndex)
      })
    }
    startIndex = -1
  }

  for (let i = 0; i < powerValues.length; i++) {
    if (pauses[i]! > 0) endSurge(i - 1)
    if (powerValues[i]! >= surgeThreshold) {
      if (startIndex < 0) startIndex = i
    } else {
      endSurge(i - 1)
    }
  }
  endSurge(powerValues.length - 1)

  return surges
}

interface RecoveryRate {
  intervalIndex: number
  startTime: number
  peakHr: number
  hr30s: number | null
  hr60s: number | null
  hr90s: number | null
  drop30s: number | null
  drop60s: number | null
  drop90s: number | null
}

/**
 * Calculate Recovery Rate Trend across all work intervals
 */
export function calculateRecoveryRateTrend(
  times: number[],
  recordedHr: number[],
  intervals: Interval[]
): RecoveryRate[] {
  if (!recordedHr || recordedHr.length === 0 || !intervals) return []
  const hrStream = replaceImplausibleHeartRate(recordedHr)

  const workIntervals = intervals.filter((i) => i.type === 'WORK')
  const results: RecoveryRate[] = []
  const pauseAfter = estimatePauseGapSeconds(times)

  workIntervals.forEach((interval, idx) => {
    const endIdx = interval.end_index
    const peakHr = hrStream[endIdx]
    const endTime = times[endIdx]

    if (!(peakHr! > 0) || endTime === undefined) return

    const [hr30s, hr60s, hr90s] = [30, 60, 90].map((offset) =>
      heartRateAfter(times, hrStream, endIdx, offset, pauseAfter)
    ) as [number | null, number | null, number | null]

    results.push({
      intervalIndex: idx,
      startTime: endTime,
      peakHr: peakHr!,
      hr30s,
      hr60s,
      hr90s,
      drop30s: hr30s !== null ? peakHr! - hr30s : null,
      drop60s: hr60s !== null ? peakHr! - hr60s : null,
      drop90s: hr90s !== null ? peakHr! - hr90s : null
    })
  })

  return results
}
