import type { Prisma, Workout } from '@prisma/client'
import { isPlanLeg } from '../../shared/multisport'
import { discardPlanAdherence } from './outdated-adherence'
import { completeLinkedPlan } from './planned-workout-linking'
import { workoutRepository } from './repositories/workoutRepository'
import { discardResultsOfOldLoad } from './workout-analysis-result'

/** Where `customMetrics` keeps what a merge moved to a workout, so that a separation can undo it. */
const KEY = 'movedByMerge'
const LOAD_FIELDS = ['tss', 'trainingLoad']

interface MovedLoad {
  from: string
  tss: number
  trainingLoad: number | null
  before: { tss: number | null; trainingLoad: number | null; marks: string[] }
}
interface MovedPlan {
  from: string
  planId: string
  manual: boolean
  wasManual: boolean
  autoLinkDisabledAt: string | null
  /** The planned workout that the moved one took the place of. */
  displacedPlanId?: string
  /** The record of that one, where a merge had moved it here as well. */
  displaced?: MovedPlan
}
interface MergeRecord {
  load?: MovedLoad
  plan?: MovedPlan
}

type Row = Partial<Workout> & { id: string }

const readMetrics = (row: Row) => (row.customMetrics ?? {}) as Record<string, unknown>
const readRecord = (row: Row) => (readMetrics(row)[KEY] ?? {}) as MergeRecord
const isManualPlan = (fields: string[] | undefined) => !!fields?.includes('plannedWorkoutId')
const holdsLoad = (row: Row, load: MovedLoad) =>
  row.tss === load.tss &&
  (row.trainingLoad ?? null) === load.trainingLoad &&
  !!row.manuallyEditedFields?.includes('tss')

function withRecord(row: Row, record: MergeRecord) {
  const { [KEY]: _, ...metrics } = readMetrics(row)
  return (
    record.load || record.plan ? { ...metrics, [KEY]: record } : metrics
  ) as Prisma.InputJsonValue
}

/**
 * The record to write with a merge that moves the load or the planned workout of a copy to
 * `receiver`, given the values before the merge and the `update` it writes.
 */
export function mergeRecord(
  receiver: Row,
  update: Record<string, any>,
  donors: { load?: Row; plan?: Row }
): { customMetrics?: Prisma.InputJsonValue } {
  const record = { ...readRecord(receiver) }
  const { load, plan } = donors
  if (load && update.tss != null) {
    // A donor that got the load from another copy passes on whose it is
    const earlier = readRecord(load).load
    record.load = {
      from: earlier && holdsLoad(load, earlier) ? earlier.from : load.id,
      tss: update.tss,
      trainingLoad: update.trainingLoad ?? null,
      before: {
        tss: receiver.tss ?? null,
        trainingLoad: receiver.trainingLoad ?? null,
        marks: LOAD_FIELDS.filter((field) => receiver.manuallyEditedFields?.includes(field))
      }
    }
  }
  if (plan && update.plannedWorkoutId) {
    const earlier = readRecord(plan).plan
    const own = readRecord(receiver).plan
    record.plan = {
      from: earlier?.planId === update.plannedWorkoutId ? earlier!.from : plan.id,
      planId: update.plannedWorkoutId,
      manual: isManualPlan(update.manuallyEditedFields ?? receiver.manuallyEditedFields),
      wasManual: isManualPlan(receiver.manuallyEditedFields),
      autoLinkDisabledAt: receiver.autoLinkDisabledAt
        ? new Date(receiver.autoLinkDisabledAt).toISOString()
        : null,
      ...(receiver.plannedWorkoutId &&
        receiver.plannedWorkoutId !== update.plannedWorkoutId && {
          displacedPlanId: receiver.plannedWorkoutId,
          ...(own?.planId === receiver.plannedWorkoutId && { displaced: own })
        })
    }
  }
  if (!record.load && !record.plan) return {}
  return { customMetrics: withRecord(receiver, record) }
}

/**
 * Before `deletedId` is deleted, the first of its copies that got a load or plan from it becomes
 * where that came from. Else no later separation could tell whose it is.
 */
export async function handOverOrigin(
  tx: Prisma.TransactionClient,
  userId: string,
  deletedId: string,
  copyIds: string[]
) {
  const rows = await tx.workout.findMany({
    where: { userId, id: { in: copyIds } },
    orderBy: { id: 'asc' }
  })
  const heirs: { load?: string; plan?: string } = {}
  for (const row of rows) {
    const record = { ...readRecord(row) }
    const { load, plan } = record
    if (load?.from === deletedId) {
      record.load = heirs.load ? { ...load, from: heirs.load } : undefined
      if (holdsLoad(row, load)) heirs.load ??= row.id
    }
    if (plan?.from === deletedId) {
      record.plan = heirs.plan ? { ...plan, from: heirs.plan } : undefined
      if (row.plannedWorkoutId === plan.planId) heirs.plan ??= row.id
    }
    if (record.load === load && record.plan === plan) continue
    await tx.workout.update({
      where: { id: row.id },
      data: { customMetrics: withRecord(row, record) }
    })
  }
}

/** Whether the plan still exists and no other activity has taken it since. */
async function isFreePlan(
  tx: Prisma.TransactionClient,
  userId: string,
  planId: string,
  workout: Pick<Workout, 'id' | 'type'>,
  exceptIds: string[] = []
) {
  const plan = await tx.plannedWorkout.findFirst({
    where: { id: planId, userId },
    select: { type: true, title: true }
  })
  if (!plan) return false
  const others = await tx.workout.findMany({
    where: {
      userId,
      plannedWorkoutId: planId,
      isDuplicate: false,
      id: { notIn: [workout.id, ...exceptIds] }
    },
    select: { type: true }
  })
  // The legs of a triathlon share their plan
  return others.length === 0 || [workout, ...others].every(({ type }) => isPlanLeg(plan, type))
}

/**
 * A hidden copy keeps its link, but its plan is open again and another activity can have completed
 * it since. Call it before the copy counts again: it clears the link in that case. `replacedIds` are
 * the workouts whose place the copy takes. Returns the link that is left.
 */
export async function releaseTakenPlan(
  tx: Prisma.TransactionClient,
  userId: string,
  workout: Pick<Workout, 'id' | 'type' | 'plannedWorkoutId' | 'manuallyEditedFields'>,
  replacedIds?: string[]
): Promise<Pick<Workout, 'plannedWorkoutId' | 'manuallyEditedFields'>> {
  const { id, plannedWorkoutId, manuallyEditedFields } = workout
  if (!plannedWorkoutId || (await isFreePlan(tx, userId, plannedWorkoutId, workout, replacedIds))) {
    return { plannedWorkoutId, manuallyEditedFields }
  }
  const data = {
    plannedWorkoutId: null,
    manuallyEditedFields: (manuallyEditedFields ?? []).filter(
      (field) => field !== 'plannedWorkoutId'
    )
  }
  await tx.workout.update({ where: { id }, data })
  await discardPlanAdherence(id, tx)
  await workoutRepository.markAnalysisOutdated(id, undefined, tx)
  return data
}

/**
 * Takes back what merges moved between a workout and the copies it is separated from, where the
 * value is still the moved one. Returns the dates of the workouts that changed.
 */
export async function returnMovedValues(
  tx: Prisma.TransactionClient,
  userId: string,
  separatedId: string,
  otherIds: string[]
): Promise<Date[]> {
  if (otherIds.length === 0) return []
  const rows = await tx.workout.findMany({
    where: { userId, id: { in: [separatedId, ...otherIds] } }
  })
  const isParted = (row: Row, from: string) =>
    row.id === separatedId ? otherIds.includes(from) : from === separatedId

  const dates: Date[] = []
  for (const row of rows) {
    const { load, plan } = readRecord(row)
    const isLoadParted = !!load && isParted(row, load.from)
    const isPlanParted = !!plan && isParted(row, plan.from)
    if (!isLoadParted && !isPlanParted) continue

    const data: Record<string, any> = {}
    let fields = row.manuallyEditedFields ?? []
    const restoredLoad =
      isLoadParted && holdsLoad(row, load!)
        ? { tss: load!.before.tss, trainingLoad: load!.before.trainingLoad }
        : null
    if (restoredLoad) {
      fields = [...fields.filter((field) => !LOAD_FIELDS.includes(field)), ...load!.before.marks]
      Object.assign(data, restoredLoad, { manuallyEditedFields: fields })
    }
    const isPlanReturned =
      isPlanParted &&
      row.plannedWorkoutId === plan!.planId &&
      isManualPlan(fields) === plan!.manual &&
      rows.some((other) => other.id === plan!.from && other.plannedWorkoutId === plan!.planId)
    let displacedPlanId: string | null = null
    let displaced: MovedPlan | undefined
    if (isPlanReturned) {
      // The last merge goes first: what it displaced can itself belong to a copy that is parted
      let undone = plan!
      displaced = undone.displaced
      while (
        displaced &&
        (isParted(row, displaced.from) || !(await isFreePlan(tx, userId, displaced.planId, row)))
      ) {
        undone = displaced
        displaced = undone.displaced
      }
      const planId = undone.displacedPlanId
      if (planId && (displaced || (await isFreePlan(tx, userId, planId, row)))) {
        displacedPlanId = planId
      }
      fields = fields.filter((field) => field !== 'plannedWorkoutId')
      // A mark without its plan would make the next plan look chosen by hand
      if (undone.wasManual && (displacedPlanId || !planId)) fields.push('plannedWorkoutId')
      Object.assign(data, {
        plannedWorkoutId: displacedPlanId,
        manuallyEditedFields: fields,
        autoLinkDisabledAt:
          row.autoLinkDisabledAt ??
          (undone.autoLinkDisabledAt ? new Date(undone.autoLinkDisabledAt) : null)
      })
    }

    await tx.workout.update({
      where: { id: row.id },
      data: {
        ...data,
        customMetrics: withRecord(row, {
          load: isLoadParted ? undefined : load,
          plan: isPlanParted ? displaced : plan
        })
      }
    })
    if (restoredLoad) await discardResultsOfOldLoad(row, restoredLoad, tx)
    if (isPlanReturned) {
      await completeLinkedPlan(tx, displacedPlanId)
      await discardPlanAdherence(row.id, tx)
      await workoutRepository.markAnalysisOutdated(row.id, undefined, tx)
    }
    if (restoredLoad || isPlanReturned) dates.push(row.date)
  }
  return dates
}
