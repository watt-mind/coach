import { prisma } from './db'
import { MEASURED_FIELDS } from './outdated-adherence'

const STORED_SELECT = { tss: true, rawJson: true, fitFile: { select: { id: true } } } as const

/**
 * Wahoo workouts with a FIT file used to be stored under the `fit_file` source. Give such a row
 * its provider identity back, so that the upsert matches it instead of adding a second copy.
 */
export async function restoreWahooIdentity(userId: string, externalId: string) {
  const current = await prisma.workout.findUnique({
    where: { userId_source_externalId: { userId, source: 'wahoo', externalId } },
    select: STORED_SELECT
  })
  if (current) return current

  const stored = await prisma.workout.findUnique({
    where: { userId_source_externalId: { userId, source: 'fit_file', externalId } },
    select: { ...STORED_SELECT, id: true }
  })
  // Only the Wahoo import saves a Wahoo workout as the raw data of a FIT file.
  const raw = stored?.rawJson as Record<string, any> | null | undefined
  if (!stored || raw?.workout_type_id === undefined) return
  if (String(raw.id) !== externalId.replace(/_session_\d+$/, '')) return

  await prisma.workout.update({ where: { id: stored.id }, data: { source: 'wahoo' } })
  return stored
}

/** Values of the whole activity, which a multisport file splits between its sessions. */
const SESSION_TOTALS = [
  'date',
  'type',
  'durationSec',
  'elapsedTimeSec',
  'distanceMeters',
  'elevationGain',
  'calories',
  'kilojoules',
  'tss',
  'averageWatts',
  'normalizedPower',
  'weightedAvgWatts',
  'averageHr',
  'averageCadence',
  'averageSpeed'
]

/** The load that Wahoo sent with a summary. */
const summaryLoad = (rawJson: any) => rawJson?.workout_summary?.power_bike_tss_last ?? null

/**
 * The part of a Wahoo summary that may update a stored workout, which can hold more detailed
 * values from the FIT file.
 */
export async function buildWahooSummaryUpdate<T extends { externalId: string; rawJson?: unknown }>(
  userId: string,
  normalized: T,
  stored?: Awaited<ReturnType<typeof restoreWahooIdentity>>
): Promise<Partial<T>> {
  const update: Record<string, unknown> = Object.fromEntries(
    Object.entries(normalized).filter(([, value]) => value !== null)
  )
  if (update.type === 'Other') delete update.type

  const secondSession = await prisma.workout.findFirst({
    where: {
      userId,
      source: { in: ['wahoo', 'fit_file'] },
      externalId: `${normalized.externalId}_session_2`
    },
    select: { id: true }
  })
  if (secondSession) {
    for (const field of SESSION_TOTALS) Reflect.deleteProperty(update, field)
  } else if (stored?.fitFile) {
    for (const field of MEASURED_FIELDS) Reflect.deleteProperty(update, field)
    // The load of the file can differ from that of the summary. Only a new one is a correction.
    const isSameLoad = summaryLoad(stored.rawJson) === summaryLoad(normalized.rawJson)
    if (stored.tss !== null && isSameLoad) delete update.tss
  }
  return update as Partial<T>
}
