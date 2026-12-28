import { Prisma, type PrismaClient } from '@prisma/client'

/** How many samples of each kind a recording holds. Zeros fill the time without a reading. */
type RecordingSize = { heartRate: number; power: number; track: number; time: number }
/** Of a workout without a stored recording. */
const NO_RECORDING: RecordingSize = { heartRate: 0, power: 0, track: 0, time: 0 }
const sizeOf = (workout: any): RecordingSize => workout.recording ?? NO_RECORDING

/** How much a recording holds besides the track. */
export function countSamples(workout: any): number {
  const { heartRate, power, time } = sizeOf(workout)
  return heartRate + power + time
}

const CHUNK_SIZE = 200

const keyOf = (w: any) => `${new Date(w.date).getTime()} ${w.durationSec}`

/** Two uploads of a FIT file that say the same about when it was. */
export const isRepeatedUpload = (a: any, b: any) =>
  a.source === 'fit_file' && b.source === 'fit_file' && keyOf(a) === keyOf(b)

/** Whether the athlete put something into it that a merge would not keep in view. */
export const isEditedUpload = (workout: any) =>
  Boolean(
    workout.manuallyEditedFields?.length ||
    workout.notes ||
    workout.feedback ||
    workout.feedbackText
  )

/** Adds `recording` to the workouts with these ids, which the choice between copies needs. */
export async function attachRecordingSizes<T extends { id: string }>(
  prisma: Pick<PrismaClient, '$queryRaw'>,
  workouts: T[],
  ids: string[]
): Promise<(T & { recording?: RecordingSize })[]> {
  if (ids.length === 0) return workouts

  const sizes = new Map<string, RecordingSize>(ids.map((id) => [id, NO_RECORDING]))
  for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
    const rows = await prisma.$queryRaw<({ workoutId: string } & RecordingSize)[]>`
      SELECT "workoutId",
        COALESCE(cardinality(array_remove(array_remove("heartrate", 0), NULL)), 0) AS "heartRate",
        COALESCE(cardinality(array_remove(array_remove("watts", 0), NULL)), 0) AS "power",
        COALESCE(cardinality("lat"), 0) AS "track",
        COALESCE(cardinality("time"), 0) AS "time"
      FROM "WorkoutStreamV2"
      WHERE "workoutId" IN (${Prisma.join(ids.slice(i, i + CHUNK_SIZE))})
    `
    for (const { workoutId, ...size } of rows) sizes.set(workoutId, size)
  }
  return workouts.map((w) => (sizes.has(w.id) ? { ...w, recording: sizes.get(w.id) } : w))
}

/**
 * Sorts repeated uploads, the one to show first: what the athlete worked on, then the one with a
 * GPS track, then the one with the most samples. A merge moves none of these.
 */
export function compareRepeatedUploads(a: any, b: any): number {
  return (
    Number(isEditedUpload(b)) - Number(isEditedUpload(a)) ||
    Number(sizeOf(b).track > 1) - Number(sizeOf(a).track > 1) ||
    countSamples(b) - countSamples(a)
  )
}

/** Whether `kept` has as much of each recorded series as `copy`, apart from a few samples. */
export function coversRecording(kept: any, copy: any): boolean {
  const [keptSize, copySize] = [sizeOf(kept), sizeOf(copy)]
  return (['heartRate', 'power', 'track'] as const).every(
    (series) => keptSize[series] >= copySize[series] * 0.9
  )
}

/** The one with the fullest recording, if possible with the track, or none without recordings. */
export function findFullestRecording<T>(workouts: T[]): T | undefined {
  const recorded = workouts
    .filter((w) => countSamples(w) > 0)
    .sort((a, b) => countSamples(b) - countSamples(a))
  const [fullest] = recorded
  return recorded.find((w) => sizeOf(w).track > 1 && coversRecording(w, fullest)) ?? fullest
}

/**
 * Groups the copies, and reads the sizes of the recordings only where a merge is due. The sizes can
 * change the groups, so it goes on until they are known for all members.
 */
export async function groupByRecording<
  T extends { id: string },
  G extends { workouts: { id: string }[] }
>(
  prisma: Pick<PrismaClient, '$queryRaw'>,
  workouts: T[],
  findGroups: (workouts: T[]) => G[]
): Promise<G[]> {
  const known = new Set<string>()
  let rows = workouts
  for (;;) {
    const groups = findGroups(rows)
    const members = new Set(groups.flatMap((group) => group.workouts.map((w) => w.id)))
    const ids = [...members].filter((id) => !known.has(id))
    if (ids.length === 0) return groups
    for (const id of ids) known.add(id)
    rows = await attachRecordingSizes(prisma, rows, ids)
  }
}

/** Whether a copy has all of what `first` recorded and `first` lacks some of the copy's. */
export function hasMore(copy: any, first: any): boolean {
  return (
    Boolean(first.recording) &&
    first.recording !== NO_RECORDING &&
    coversRecording(copy, first) &&
    !coversRecording(first, copy)
  )
}

/**
 * Whether a copy from another source has a clearly fuller recording: all of what `first` recorded,
 * and a track that `first` lacks or more than twice the samples. A merge moves the recording to a
 * workout that has none stored, so nothing is lost there.
 */
export function hasClearlyMore(copy: any, first: any): boolean {
  return (
    Boolean(first.recording) &&
    first.recording !== NO_RECORDING &&
    coversRecording(copy, first) &&
    ((sizeOf(copy).track > 1 && sizeOf(first).track <= 1) ||
      countSamples(copy) > countSamples(first) * 2)
  )
}
