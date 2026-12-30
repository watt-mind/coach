import { Command } from 'commander'
import { Prisma, type PrismaClient } from '@prisma/client'
import { BODY_RANGES, isOutOfRange } from '../../shared/body-ranges'
import { isPossibleClimb } from '../../shared/workout-limits'
import { pbDetectionService } from '../../server/utils/services/pbDetectionService'
import { garminWorkRepair } from './garmin-work'
import { createValueRepairCommand, type ValueRepair } from './value-repair'

const idsOf = (rows: { id: string }[]) => rows.map(({ id }) => id)
const ownRows = (alias: string, userId?: string) =>
  userId ? Prisma.sql`AND ${Prisma.raw(alias)}."userId" = ${userId}` : Prisma.empty

type Climb = { id: string; userId: string; elevationGain: number }

/** Hidden copies too: a merge can hand their climb to the workout that stays. */
export const climbsRepair: ValueRepair<Climb> = {
  name: 'climbs',
  what: 'Workouts',
  async find(prisma, userId) {
    const rows = await prisma.$queryRaw<
      (Climb & { type: string | null; durationSec: number | null })[]
    >`
      SELECT w."id", w."userId", w."elevationGain", w."type", w."durationSec"
      FROM "Workout" w
      WHERE (w."elevationGain" < 0 OR w."elevationGain" > 500)
        AND NOT ('elevationGain' = ANY(w."manuallyEditedFields")) ${ownRows('w', userId)}
      ORDER BY w."userId", w."id"`
    return rows
      .filter((w) => !isPossibleClimb(w.type, w.elevationGain, w.durationSec))
      .map(({ id, userId, elevationGain }) => ({ id, userId, elevationGain }))
  },
  async repair(tx, rows) {
    return idsOf(
      await tx.$queryRaw<{ id: string }[]>`
        UPDATE "Workout" w SET "elevationGain" = NULL
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS old("id" text, "elevationGain" int)
        WHERE w."id" = old."id" AND w."elevationGain" = old."elevationGain"
          AND NOT ('elevationGain' = ANY(w."manuallyEditedFields"))
        RETURNING w."id"`
    )
  },
  async afterRepair(rows) {
    for (const { id, userId } of rows) await pbDetectionService.rebuildUnsupported(userId, id)
  },
  async restore(tx, rows) {
    return idsOf(
      await tx.$queryRaw<{ id: string }[]>`
        UPDATE "Workout" w SET "elevationGain" = old."elevationGain"
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS old("id" text, "elevationGain" int)
        WHERE w."id" = old."id" AND w."elevationGain" IS NULL
          AND NOT ('elevationGain' = ANY(w."manuallyEditedFields"))
        RETURNING w."id"`
    )
  }
}

type HeartRate = { id: string; userId: string; averageHr: number | null; maxHr: number | null }

export const heartRatesRepair: ValueRepair<HeartRate> = {
  name: 'heart-rates',
  what: 'Workouts',
  find: (prisma, userId) => prisma.$queryRaw<HeartRate[]>`
    SELECT w."id", w."userId", w."averageHr", w."maxHr"
    FROM "Workout" w
    WHERE (w."averageHr" = 0 OR w."maxHr" = 0)
      AND NOT (w."manuallyEditedFields" && ARRAY['averageHr', 'maxHr']) ${ownRows('w', userId)}
    ORDER BY w."userId", w."id"`,
  async repair(tx, rows) {
    return idsOf(
      await tx.$queryRaw<{ id: string }[]>`
        UPDATE "Workout" w SET "averageHr" = nullif(w."averageHr", 0), "maxHr" = nullif(w."maxHr", 0)
        WHERE w."id" = ANY(${idsOf(rows)}) AND (w."averageHr" = 0 OR w."maxHr" = 0)
        RETURNING w."id"`
    )
  },
  async restore(tx, rows) {
    return idsOf(
      await tx.$queryRaw<{ id: string }[]>`
        UPDATE "Workout" w SET "averageHr" = old."averageHr", "maxHr" = old."maxHr"
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
          AS old("id" text, "averageHr" int, "maxHr" int)
        WHERE w."id" = old."id" AND w."averageHr" IS NOT DISTINCT FROM nullif(old."averageHr", 0)
          AND w."maxHr" IS NOT DISTINCT FROM nullif(old."maxHr", 0)
        RETURNING w."id"`
    )
  }
}

type Stress = { id: string; userId: string; stress: number }

/** Garmin sends -1 and -2 for a day without enough measurements. */
export const stressRepair: ValueRepair<Stress> = {
  name: 'stress',
  what: 'Wellness days',
  find: (prisma, userId) => prisma.$queryRaw<Stress[]>`
    SELECT d."id", d."userId", d."stress" FROM "Wellness" d
    WHERE d."stress" < 0 ${ownRows('d', userId)}
    ORDER BY d."userId", d."id"`,
  async repair(tx, rows) {
    return idsOf(
      await tx.$queryRaw<{ id: string }[]>`
        UPDATE "Wellness" d SET "stress" = NULL
        WHERE d."id" = ANY(${idsOf(rows)}) AND d."stress" < 0 RETURNING d."id"`
    )
  },
  async restore(tx, rows) {
    return idsOf(
      await tx.$queryRaw<{ id: string }[]>`
        UPDATE "Wellness" d SET "stress" = old."stress"
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS old("id" text, "stress" int)
        WHERE d."id" = old."id" AND d."stress" IS NULL RETURNING d."id"`
    )
  }
}

type Day = { id: string; userId: string }

const moveDays = async (tx: Prisma.TransactionClient, rows: Day[], toThaiYear: boolean) => {
  const years = Prisma.raw(`${toThaiYear ? '+' : '-'} interval '543 years'`)
  const isMovable = toThaiYear
    ? Prisma.sql`d."date" < '2400-01-01'`
    : Prisma.sql`d."date" >= '2400-01-01'`
  const moved = idsOf(
    await tx.$queryRaw<{ id: string }[]>`
      UPDATE "Wellness" d SET "date" = (d."date" ${years})::date
      WHERE d."id" = ANY(${idsOf(rows)}) AND ${isMovable} AND NOT EXISTS (
        SELECT 1 FROM "Wellness" o
        WHERE o."userId" = d."userId" AND o."date" = (d."date" ${years})::date
      )
      RETURNING d."id"`
  )
  await tx.$executeRaw`
    UPDATE "BodyMeasurementEntry" d SET "recordedAt" = d."recordedAt" ${years}
    WHERE d."sourceRefType" = 'wellness' AND d."sourceRefId" = ANY(${moved})
      AND ${toThaiYear ? Prisma.sql`d."recordedAt" < '2400-01-01'` : Prisma.sql`d."recordedAt" >= '2400-01-01'`}`
  return moved
}

/** Days with the year of the Thai calendar. One whose real day is stored too stays as it is. */
export const daysRepair: ValueRepair<Day> = {
  name: 'wellness-days',
  what: 'Wellness days',
  find: (prisma, userId) => prisma.$queryRaw<Day[]>`
    SELECT d."id", d."userId" FROM "Wellness" d
    WHERE d."date" >= '2400-01-01' ${ownRows('d', userId)} AND NOT EXISTS (
      SELECT 1 FROM "Wellness" o
      WHERE o."userId" = d."userId" AND o."date" = (d."date" - interval '543 years')::date
    )
    ORDER BY d."userId", d."id"`,
  repair: (tx, rows) => moveDays(tx, rows, false),
  restore: (tx, rows) => moveDays(tx, rows, true)
}

type Work = { id: string; userId: string; kilojoules: number }

/** These providers send the energy burned or, for Hevy, the weight lifted. Never mechanical work. */
const SOURCES_WITHOUT_WORK = Prisma.sql`('oura', 'whoop', 'hevy')`

export const workRepair: ValueRepair<Work> = {
  name: 'work',
  what: 'Workouts',
  // Also workouts that took the value over from a hidden copy
  find: (prisma, userId) => prisma.$queryRaw<Work[]>`
    SELECT w."id", w."userId", w."kilojoules" FROM "Workout" w
    WHERE w."kilojoules" IS NOT NULL AND NOT ('kilojoules' = ANY(w."manuallyEditedFields"))
      ${ownRows('w', userId)}
      AND (w."source" IN ${SOURCES_WITHOUT_WORK} OR EXISTS (
        SELECT 1 FROM "Workout" copy
        WHERE copy."duplicateOf" = w."id" AND copy."isDuplicate"
          AND copy."kilojoules" = w."kilojoules" AND w."kilojoules" > 0
          AND copy."source" IN ${SOURCES_WITHOUT_WORK}
      ))
    ORDER BY w."userId", w."id"`,
  repair: garminWorkRepair.repair,
  restore: garminWorkRepair.restore
}

type Start = { id: string; userId: string; date: Date | string; offset: number }

/** Polar sends the local start time next to its offset from UTC in minutes. */
export const polarStartsRepair: ValueRepair<Start> = {
  name: 'polar-starts',
  what: 'Workouts',
  find: (prisma, userId) => prisma.$queryRaw<Start[]>`
    WITH polar AS MATERIALIZED (
      SELECT w."id", w."userId", w."date", w."rawJson"->>'start_time' AS start,
        CASE WHEN jsonb_typeof(w."rawJson"->'start_time_utc_offset') = 'number'
          THEN (w."rawJson"->>'start_time_utc_offset')::float::int END AS "offset"
      FROM "Workout" w
      WHERE w."source" = 'polar' ${ownRows('w', userId)}
        AND w."rawJson"->>'start_time' ~ '^\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d(:[0-9.]+)?$'
    )
    SELECT "id", "userId", "date", "offset" FROM polar
    WHERE "offset" <> 0 AND "offset" BETWEEN -840 AND 840
      AND abs(extract(epoch FROM "date" - start::timestamp)) < 60
    ORDER BY "userId", "id"`,
  async repair(tx, rows) {
    return idsOf(
      await tx.$queryRaw<{ id: string }[]>`
        UPDATE "Workout" w SET "date" = w."date" - make_interval(mins => old."offset")
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
          AS old("id" text, "date" timestamp, "offset" int)
        WHERE w."id" = old."id" AND w."date" = old."date"
        RETURNING w."id"`
    )
  },
  async restore(tx, rows) {
    return idsOf(
      await tx.$queryRaw<{ id: string }[]>`
        UPDATE "Workout" w SET "date" = old."date"
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
          AS old("id" text, "date" timestamp, "offset" int)
        WHERE w."id" = old."id" AND w."date" = old."date" - make_interval(mins => old."offset")
        RETURNING w."id"`
    )
  }
}

type Fix = { height: number; fixed: number | null }
type Height = Fix & { id: string; userId: string; entries: (Fix & { id: string })[] }

/** Inches that were stored as centimetres are converted. What else it was, nobody can tell. */
export function fixedHeight(height: number, units: string | null): number | null {
  const cm = Math.round(height * 2.54)
  return units === 'ft/in' && height < BODY_RANGES.height.min && cm >= 120 ? cm : null
}

export const heightsRepair: ValueRepair<Height> = {
  name: 'heights',
  what: 'Profiles',
  async find(prisma: PrismaClient, userId) {
    const { min, max } = BODY_RANGES.height
    const users = await prisma.user.findMany({
      where: { id: userId, OR: [{ height: { lt: min } }, { height: { gt: max } }] },
      select: {
        id: true,
        height: true,
        heightUnits: true,
        bodyMeasurementEntries: {
          where: { metricKey: 'height', isDeleted: false },
          select: { id: true, value: true }
        }
      },
      orderBy: { id: 'asc' }
    })
    return users.map(({ id, height, heightUnits, bodyMeasurementEntries }) => ({
      id,
      userId: id,
      height: height!,
      fixed: fixedHeight(height!, heightUnits),
      entries: bodyMeasurementEntries
        .filter((entry) => isOutOfRange('height', entry.value))
        .map((entry) => ({
          id: entry.id,
          height: entry.value,
          fixed: fixedHeight(entry.value, heightUnits)
        }))
    }))
  },
  async repair(tx, rows) {
    const changed: string[] = []
    for (const { id, height, fixed, entries } of rows) {
      const { count } = await tx.user.updateMany({
        where: { id, height },
        data: { height: fixed }
      })
      if (count === 0) continue
      changed.push(id)
      for (const entry of entries) {
        await tx.bodyMeasurementEntry.updateMany({
          where: { id: entry.id, value: entry.height, isDeleted: false },
          data: entry.fixed === null ? { isDeleted: true } : { value: entry.fixed }
        })
      }
    }
    return changed
  },
  async restore(tx, rows) {
    const changed: string[] = []
    for (const { id, height, fixed, entries } of rows) {
      const { count } = await tx.user.updateMany({
        where: { id, height: fixed },
        data: { height }
      })
      if (count === 0) continue
      changed.push(id)
      for (const entry of entries) {
        await tx.bodyMeasurementEntry.updateMany({
          where: { id: entry.id, value: entry.fixed ?? entry.height },
          data: { value: entry.height, isDeleted: false }
        })
      }
    }
    return changed
  }
}

export default new Command('impossible-values')
  .description('Clear or correct stored values that cannot be right and that imports refuse by now')
  .addCommand(
    createValueRepairCommand(climbsRepair).description(
      'Clear climbs that the time rules out, and work out the records again that they held'
    )
  )
  .addCommand(
    createValueRepairCommand(heartRatesRepair).description('Clear a heart rate of 0 of workouts')
  )
  .addCommand(
    createValueRepairCommand(stressRepair).description('Clear a stress below 0 of wellness days')
  )
  .addCommand(
    createValueRepairCommand(daysRepair).description(
      'Move wellness days with the year of the Thai calendar to the real year'
    )
  )
  .addCommand(
    createValueRepairCommand(heightsRepair).description(
      'Convert heights in inches that are stored as centimetres, and clear other impossible ones'
    )
  )
  .addCommand(
    createValueRepairCommand(workRepair).description(
      'Clear the work of Oura, WHOOP and Hevy workouts, which is energy burned or weight lifted'
    )
  )
  .addCommand(
    createValueRepairCommand(polarStartsRepair).description(
      'Correct start times of Polar workouts that were stored without their offset from UTC'
    )
  )
  .addHelpText(
    'after',
    `
Use them with a release that contains CW-1623, or an import can bring the values back. Values that
an athlete corrected by hand stay. Undoing "climbs" doesn't bring records back; the next workout
or rebuild works them out. A start time can move a workout to another day: run "fitness" after
"polar-starts".
`
  )
