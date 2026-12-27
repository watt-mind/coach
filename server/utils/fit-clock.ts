import { estimatePauseGapSeconds } from '../../shared/sample-clock'

type FitMessages = { sessions?: any[]; laps?: any[]; records?: any[]; events?: any[] }

/** Smaller FIT timestamps count from when the device was switched on: its clock was not set yet. */
const FIRST_CLOCK_TIME = Date.UTC(1989, 11, 31) + 0x10000000 * 1000

/** A FIT timestamp in milliseconds, or null without a usable one. */
export function fitTime(value: unknown): number | null {
  if (!value) return null
  const time = new Date(value as string).getTime()
  return time >= FIRST_CLOCK_TIME ? time : null
}

/**
 * The same file with a start for each session that lacks one, taken from its records, its laps, its
 * end or the end of the session before. A start that nothing tells stays missing.
 */
export function withSessionStarts<T extends FitMessages>(fitData: T): T {
  const sessions = fitData.sessions ?? []
  if (sessions.every((session) => fitTime(session.start_time) !== null)) return fitData

  let previous: any = null
  return {
    ...fitData,
    sessions: sessions.map((session, index) => {
      const known = fitTime(session.start_time)
      if (known !== null) return (previous = session)

      const after = previous ? fitTime(previous.start_time) : -Infinity
      const before = Math.min(
        ...sessions.slice(index + 1).map((other) => fitTime(other.start_time) ?? Infinity)
      )
      // Without the start of the session before, its laps and end can't be told from this one's.
      const start =
        after === null
          ? undefined
          : startCandidates(fitData, session, index, previous).find(
              (time) => time !== null && time > after && time < before
            )
      return (previous =
        start == null
          ? { ...session, start_time: undefined }
          : { ...session, start_time: new Date(start) })
    })
  }
}

/** Timestamps are whole seconds and durations are not. */
const MAX_START_DIFFERENCE_MS = 2000

function startCandidates(fitData: FitMessages, session: any, index: number, previous: any) {
  const lap = fitTime(fitData.laps?.[session.first_lap_index ?? (index === 0 ? 0 : -1)]?.start_time)
  const end = fitTime(session.timestamp)
  const elapsedSec = session.total_elapsed_time || session.total_timer_time
  const fromEnd = end !== null && elapsedSec ? end - elapsedSec * 1000 : null
  if (!previous) {
    const firstRecord = fitTime(
      fitData.records?.find((record) => fitTime(record?.timestamp) !== null)?.timestamp
    )
    // The first sample can come long after the start, as while the device looked for its sensors.
    const isLapConfirmed =
      lap !== null &&
      fromEnd !== null &&
      Boolean(session.total_elapsed_time) &&
      Math.abs(lap - fromEnd) <= MAX_START_DIFFERENCE_MS &&
      lap <= (firstRecord ?? Infinity)
    return [isLapConfirmed ? lap : null, firstRecord, lap, fromEnd, end]
  }

  const previousStart = fitTime(previous.start_time)!
  const endAfter = (sec?: number) => (sec ? previousStart + sec * 1000 : null)
  return [
    lap,
    session.total_elapsed_time ? fromEnd : null,
    endAfter(previous.total_elapsed_time),
    fitTime(previous.timestamp),
    endAfter(previous.total_timer_time)
  ]
}

/** A stretch without recording, in seconds since the start of the streams. */
export type Pause = { from: number; to: number }

/**
 * When the timer stood still. The events of the timer tell it; when they hold no pause, the longest
 * gaps between the records are taken, up to the time that `timerSec` leaves unexplained.
 */
export function findPauses(
  { records = [], events = [], sessions = [] }: FitMessages,
  timerSec?: number | null
): Pause[] {
  const samples = records.filter((record) => fitTime(record?.timestamp) !== null)
  const start = samples.length
    ? fitTime(samples[0].timestamp)! - (samples[0].elapsed_time || 0) * 1000
    : fitTime(sessions[0]?.start_time)
  if (start === null) return []

  const timer = events.filter(
    (event) => event?.event === 'timer' && fitTime(event.timestamp) !== null
  )
  if (timer.some((event) => String(event.event_type).startsWith('stop'))) {
    const pauses: Pause[] = []
    let stoppedAt: number | null = null
    for (const { event_type, timestamp } of timer) {
      const at = (fitTime(timestamp)! - start) / 1000
      if (String(event_type).startsWith('stop')) stoppedAt ??= at
      else if (event_type === 'start' && stoppedAt !== null) {
        if (at > stoppedAt) pauses.push({ from: stoppedAt, to: at })
        stoppedAt = null
      }
    }
    // Many devices write only the stop at the end.
    if (pauses.length > 0) return pauses
  }

  if (!timerSec) return []
  const times = samples.map((record) => (fitTime(record.timestamp)! - start) / 1000)
  let unexplained = (times.at(-1) ?? 0) - (times[0] ?? 0) - timerSec
  const pauseAfter = estimatePauseGapSeconds(times)
  return times
    .slice(1)
    .map((to, i) => ({ from: times[i]!, to }))
    .filter(({ from, to }) => to - from > pauseAfter)
    .sort((a, b) => b.to - b.from - (a.to - a.from))
    .flatMap(({ from, to }) => {
      const length = Math.min(to - from, unexplained)
      if (length <= 0) return []
      unexplained -= length
      return [{ from: to - length, to }]
    })
    .sort((a, b) => a.from - b.from)
}

/** Stream times with the pauses left out. */
export function toActiveTimes(times: number[], pauses: Pause[]): number[] {
  if (pauses.length === 0) return times
  let next = 0
  let pausedSec = 0
  let previous = -Infinity
  return times.map((time) => {
    // The clock of a device can be set back
    if (time < previous) next = pausedSec = 0
    previous = time
    for (; next < pauses.length && pauses[next]!.to <= time; next++) {
      pausedSec += Math.max(0, pauses[next]!.to - Math.max(0, pauses[next]!.from))
    }
    const current = pauses[next]
    return time - pausedSec - (current ? Math.max(0, time - Math.max(0, current.from)) : 0)
  })
}
