import { prisma } from './db'
import { extractFitStreams, type normalizeFitSession } from './fit'
import { isCurrentFitFile } from './fit-file-versions'
import { isEstimatedTSS } from './workout-edits'
import { replaceImplausiblePower } from './stream-plausibility'
import { workoutStreamRepository } from './repositories/workoutStreamRepository'

/** What a recording is told by. The type is left out: the athlete and our own rules change it. */
const SUMMARY_FIELDS = [
  'durationSec',
  'distanceMeters',
  'calories',
  'averageHr',
  'maxHr',
  'averageWatts'
] as const

/**
 * Our own calculation and merges fill or change these, so a stored value may differ. But a file
 * that brings one the workout lacks has something new.
 */
const ADDED_FIELDS = [
  'elevationGain',
  'maxWatts',
  'normalizedPower',
  'averageCadence',
  'maxCadence',
  'averageSpeed',
  'tss'
] as const

/** Distances are stored as floats, so they are compared to the meter. */
const TOLERANCE = 1

/** Copies from before this check have the same data, so the first few tell enough. */
const MAX_CANDIDATES = 3

type SummaryField = (typeof SUMMARY_FIELDS)[number] | (typeof ADDED_FIELDS)[number]
type Session = {
  /** What the file states, without values that we work out from the records. */
  summary: { date: Date } & Partial<Pick<ReturnType<typeof normalizeFitSession>, SummaryField>>
  records: any[]
  /** Channels that older imports did not read, so a stored recording may lack them. */
  newChannels?: string[]
}
type StoredSummary = {
  durationSec: number | null
  distanceMeters: number | null
  calories?: number | null
  averageHr?: number | null
  maxHr?: number | null
}
type StoredWorkout = { [K in SummaryField]: number | null } & {
  tssEstimate: number | null
  manuallyEditedFields: string[]
}

/**
 * Whether a stored workout holds everything that the summary of a session says. It can hold more,
 * because merges fill gaps, and other values where the athlete corrected them.
 */
function holdsSummary(stored: StoredWorkout, summary: Session['summary']): boolean {
  const isKnown = (field: SummaryField) =>
    !summary[field] || stored.manuallyEditedFields.includes(field)
  return (
    SUMMARY_FIELDS.every(
      (field) => isKnown(field) || Math.abs((stored[field] ?? 0) - summary[field]!) < TOLERANCE
    ) &&
    ADDED_FIELDS.every(
      (field) =>
        isKnown(field) ||
        // A missing ascent is stored as 0, and a missing load as our estimate.
        (Boolean(stored[field]) && !(field === 'tss' && isEstimatedTSS(stored)))
    )
  )
}

/**
 * How much a sample can differ between two encodings of the same recording. The channels that are
 * not here follow from others, or were stored in another way before.
 */
const SAMPLE_TOLERANCES: Record<string, number> = {
  distance: 1,
  velocity: 0.1,
  heartrate: 1,
  cadence: 1,
  watts: 1,
  altitude: 1,
  latlng: 0.00005,
  targetPower: 1
}

/** For each sample of the file the stored one of the same second, or null when one is missing. */
function matchSamples(times: number[], storedTimes: unknown): number[] | null {
  if (!Array.isArray(storedTimes)) return null
  // Also for a clock that was set back during the recording
  if (times.every((time, i) => storedTimes[i] === Math.trunc(time))) return times.map((_, i) => i)
  const matches: number[] = []
  let index = 0
  for (const time of times) {
    while (index < storedTimes.length && storedTimes[index] < Math.trunc(time)) index++
    if (storedTimes[index] !== Math.trunc(time)) return null
    matches.push(index)
    // Two samples of the same second each have their own
    if (storedTimes[index + 1] === storedTimes[index]) index++
  }
  return matches
}

function holdsSamples(channel: string, kept: any[], samples: any[], matches: number[]): boolean {
  const tolerance = SAMPLE_TOLERANCES[channel]
  if (tolerance === undefined) return true
  // Only the way covered counts: the start of a leg in a multisport file was off in older imports.
  const isDistance = channel === 'distance'
  const [keptStart, start] = isDistance ? [kept[matches[0]!], samples[0]] : [0, 0]
  const isClose = (a: number, b: number) => Math.abs(a - b) <= tolerance + 1e-6
  return samples.every((sample, i) => {
    const stored = kept[matches[i]!]
    return Array.isArray(sample)
      ? sample.every((value, axis) => isClose(value, stored?.[axis]))
      : isClose(sample - start, stored - keptStart)
  })
}

/** Whether a stored workout has every channel of a recording, with no fewer and the same samples. */
async function holdsRecords(
  workoutId: string,
  records: any[],
  newChannels: string[] = []
): Promise<boolean> {
  const streams = extractFitStreams(records)
  streams.watts = replaceImplausiblePower(streams.watts)
  const channels = Object.entries(streams).filter(
    // Imports from before the temperature was read lack it, and are the same recording.
    ([channel, samples]) => samples.length > 0 && channel !== 'temp'
  )
  if (channels.length === 0) return true
  const stored = (await workoutStreamRepository.findByWorkoutId(workoutId)) as Record<
    string,
    unknown
  > | null
  const matches = matchSamples(streams.time, stored?.time)
  return channels.every(([channel, samples]) => {
    const kept = stored?.[channel]
    if (newChannels.includes(channel) && !(Array.isArray(kept) && kept.length > 0)) return true
    if (!Array.isArray(kept) || kept.length < samples.length) return false
    return (
      streams.time.length === 0 ||
      (matches !== null && holdsSamples(channel, kept, samples, matches))
    )
  })
}

/** Two exports of one recording can correct one of these, but hardly all of them. */
const RECORDED_CHANNELS = ['heartrate', 'watts', 'distance'] as const
const MIN_AGREEING_SHARE = 0.9
/** Fewer can agree by chance. */
const MIN_SHARED_SAMPLES = 10

/** Two exports of one recording round or recalculate a value, but hardly change it by more. */
const CLEAR_DIFFERENCE = 0.05

/**
 * Whether the summaries alone tell two recordings apart. A corrected export changes some values, so
 * the length has to differ and something else has to confirm it.
 */
function isOtherSummary(
  workout: StoredSummary,
  session: any,
  storedSport: string | null | undefined
): boolean {
  const differs = (a: unknown, b: unknown, share = 0) =>
    Boolean(a && b) &&
    Math.abs(Number(a) - Number(b)) > Math.max(TOLERANCE, share * Math.max(Number(a), Number(b)))
  if (!differs(workout.durationSec, session.total_timer_time)) return false
  if (isOtherSport(storedSport, session.sport)) return true
  if (workout.distanceMeters && session.total_distance) {
    return differs(workout.distanceMeters, session.total_distance)
  }
  const others = [
    [workout.calories, session.total_calories],
    [workout.averageHr, session.avg_heart_rate],
    [workout.maxHr, session.max_heart_rate]
  ].filter(([stored, stated]) => stored && stated)
  return (
    differs(workout.durationSec, session.total_timer_time, CLEAR_DIFFERENCE) &&
    others.length > 1 &&
    others.every(([stored, stated]) => differs(stored, stated, CLEAR_DIFFERENCE))
  )
}

const isOtherSport = (stored: string | null | undefined, stated: string | null | undefined) =>
  [stored, stated].every((sport) => sport && sport !== 'generic') && stored !== stated

const recordsStartOf = (records: any[]) => {
  const first = records.find((record) => record.timestamp)?.timestamp
  return first ? new Date(first).getTime() : null
}

/**
 * Whether a file is another version of the recording that a workout holds: a longer, corrected or
 * reduced one. The start and the filename don't tell, because a device whose clock was reset starts
 * every recording at the same time. True when nothing can tell, as after an import that stopped
 * halfway.
 */
export async function isSameRecording(
  workout: { id: string } & StoredSummary,
  { session, records }: { session: any; records: any[] }
): Promise<boolean> {
  const stored = await workoutStreamRepository.findByWorkoutIdOrThrow(workout.id)
  const streams = extractFitStreams(records)
  // A row without any samples does not count as a stream, but its meta names the sport.
  const extrasMeta = stored
    ? stored.extrasMeta
    : (await workoutStreamRepository.findExtrasMetaByWorkoutIds([workout.id])).get(workout.id)
  const meta = (extrasMeta ?? null) as {
    recordsStart?: string | null
    sessionSummary?: { sport?: string | null } | null
  } | null
  const storedSport = meta?.sessionSummary?.sport
  if (!stored?.time?.length || streams.time.length === 0) {
    return !isOtherSummary(workout, session, storedSport)
  }

  const start = recordsStartOf(records)
  const offsetSec =
    meta?.recordsStart && start !== null
      ? Math.round((Date.parse(meta.recordsStart) - start) / 1000)
      : 0
  const storedTimes = stored.time.map((time) => time + offsetSec)
  const indexAt = new Map(storedTimes.map((time, i) => [time, i]))
  const agrees = RECORDED_CHANNELS.some((channel) => {
    let shared = 0
    let agreeing = 0
    streams[channel].forEach((value, i) => {
      const kept = stored[channel]?.[indexAt.get(Math.trunc(streams.time[i]!)) ?? -1]
      // Zero is also what a missing sample is stored as.
      if (!value || !kept) return
      shared++
      if (Math.abs(value - kept) <= SAMPLE_TOLERANCES[channel]! + 1e-6) agreeing++
    })
    return shared >= MIN_SHARED_SAMPLES && agreeing >= shared * MIN_AGREEING_SHARE
  })
  if (agrees) return true

  return (
    !isOtherSport(storedSport, session.sport) &&
    Math.abs(storedTimes[0]! - streams.time[0]!) <= TOLERANCE &&
    Math.abs(storedTimes.at(-1)! - streams.time.at(-1)!) <= TOLERANCE
  )
}

/**
 * The workout that holds the same recording already, for a file that arrives without an id of its
 * own. Some apps send an activity again and again, each time under another name and with other
 * bytes. Null when a session of the file is new, or when the stored import never finished.
 */
export async function findWorkoutOfRepeatedFitFile(
  userId: string,
  sessions: Session[]
): Promise<string | null> {
  const stored = await prisma.workout.findMany({
    where: {
      userId,
      source: 'fit_file',
      date: { in: sessions.map(({ summary }) => summary.date) }
    },
    select: {
      id: true,
      date: true,
      durationSec: true,
      distanceMeters: true,
      calories: true,
      averageHr: true,
      maxHr: true,
      averageWatts: true,
      elevationGain: true,
      maxWatts: true,
      normalizedPower: true,
      averageCadence: true,
      maxCadence: true,
      averageSpeed: true,
      tss: true,
      tssEstimate: true,
      manuallyEditedFields: true,
      // Only the workout of a file's first session has the file, once all of it is saved.
      fitFile: { select: { createdAt: true } }
    },
    orderBy: [{ isDuplicate: 'asc' }, { createdAt: 'asc' }]
  })

  let firstId: string | null = null
  for (const [index, { summary, records, newChannels }] of sessions.entries()) {
    const candidates = stored.filter(
      (workout) =>
        workout.date.getTime() === summary.date.getTime() &&
        (index > 0 || isCurrentFitFile(workout.fitFile)) &&
        holdsSummary(workout, summary)
    )
    let match: string | undefined
    for (const { id } of candidates.slice(0, MAX_CANDIDATES)) {
      if (await holdsRecords(id, records, newChannels)) {
        match = id
        break
      }
    }
    if (!match) return null
    firstId ??= match
  }
  return firstId
}
