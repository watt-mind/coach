import { prisma } from './db'
import { extractFitStreams, type normalizeFitSession } from './fit'
import { isCurrentFitFile } from './fit-file-versions'
import { isEstimatedTSS } from './workout-edits'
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
  summary: Pick<ReturnType<typeof normalizeFitSession>, 'date' | SummaryField>
  records: any[]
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

/** Whether a stored workout has every channel of a recording, with no fewer samples. */
async function holdsRecords(workoutId: string, records: any[]): Promise<boolean> {
  const channels = Object.entries(extractFitStreams(records)).filter(
    // Imports from before the temperature was read lack it, and are the same recording.
    ([channel, samples]) => samples.length > 0 && channel !== 'temp'
  )
  if (channels.length === 0) return true
  const stored = (await workoutStreamRepository.findByWorkoutId(workoutId)) as Record<
    string,
    unknown
  > | null
  return channels.every(([channel, samples]) => {
    const kept = stored?.[channel]
    return Array.isArray(kept) && kept.length >= samples.length
  })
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
  for (const [index, { summary, records }] of sessions.entries()) {
    const candidates = stored.filter(
      (workout) =>
        workout.date.getTime() === summary.date.getTime() &&
        (index > 0 || isCurrentFitFile(workout.fitFile)) &&
        holdsSummary(workout, summary)
    )
    let match: string | undefined
    for (const { id } of candidates.slice(0, MAX_CANDIDATES)) {
      if (await holdsRecords(id, records)) {
        match = id
        break
      }
    }
    if (!match) return null
    firstId ??= match
  }
  return firstId
}
