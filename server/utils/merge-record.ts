import { createHash } from 'node:crypto'
import type { Prisma, Workout } from '@prisma/client'
import { noteText } from '../../shared/analysis-status'
import { isPlanLeg } from '../../shared/multisport'
import { getSessionRpe, getStressScore, hasEditedTss } from '../../shared/training-load'
import { discardPlanAdherence } from './outdated-adherence'
import { completeLinkedPlan } from './planned-workout-linking'
import { workoutRepository } from './repositories/workoutRepository'
import { isEstimatedTSS } from './workout-edits'
import { discardResultsOfOldLoad } from './workout-analysis-result'

/** Where `customMetrics` keeps what a merge moved to a workout, so that a separation can undo it. */
const KEY = 'movedByMerge'
const LOAD_FIELDS = ['tss', 'trainingLoad']

/** What the athlete says about a workout, as opposed to what was measured. */
const ENTRY_FIELDS = ['title', 'description', 'rpe', 'feel'] as const
type EntryField = (typeof ENTRY_FIELDS)[number] | 'notes'

interface MovedLoad {
  from: string
  measured?: boolean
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
interface MovedEntry {
  from: string
  /** The other workouts that it or an earlier value has come through. */
  via: string[]
  /** The digest of the moved value. */
  value: string
  /** The values that were replaced, and whether the athlete had entered them. */
  before: Record<string, string | number | null>
  sessionDurationSec?: number
  wasEdited: boolean
}
type MovedEntries = Partial<Record<EntryField, MovedEntry>>
interface MergeRecord {
  load?: MovedLoad
  plan?: MovedPlan
  entries?: MovedEntries
}

type Row = Partial<Workout> & { id: string }

const readMetrics = (row: Row) => (row.customMetrics ?? {}) as Record<string, unknown>
const readRecord = (row: Row) => (readMetrics(row)[KEY] ?? {}) as MergeRecord
const isManualPlan = (fields: string[] | undefined) => !!fields?.includes('plannedWorkoutId')
const holdsLoad = (row: Row, load: MovedLoad) =>
  row.tss === load.tss &&
  (row.trainingLoad ?? null) === load.trainingLoad &&
  (load.measured ? !hasEditedTss(row) : !!row.manuallyEditedFields?.includes('tss'))

function withRecord(row: Row, record: MergeRecord) {
  const { [KEY]: _, ...metrics } = readMetrics(row)
  const { load, plan, entries } = record
  const isEmpty = !load && !plan && Object.keys(entries ?? {}).length === 0
  return (isEmpty ? metrics : { ...metrics, [KEY]: record }) as Prisma.InputJsonValue
}

/** Follow only the recording that supplied both values, while the visible workout still has them. */
export function correctCopiedLoad(primary: Row, copy: Row) {
  const record = readRecord(primary)
  const load = record.load
  if (
    !load?.measured ||
    load.from !== copy.id ||
    !holdsLoad(primary, load) ||
    !copy.trainingLoad ||
    getStressScore(copy) <= 0 ||
    hasEditedTss(copy) ||
    isEstimatedTSS(copy)
  )
    return null
  const values = { tss: getStressScore(copy), trainingLoad: copy.trainingLoad }
  return {
    ...values,
    customMetrics: withRecord(primary, { ...record, load: { ...load, ...values } })
  }
}

export async function refreshCopiedLoad(
  tx: Prisma.TransactionClient,
  before: Workout | null,
  copy: Workout
) {
  if (
    !copy.isDuplicate ||
    !copy.duplicateOf ||
    (before &&
      copy.trainingLoad === before.trainingLoad &&
      getStressScore(copy) === getStressScore(before))
  )
    return
  const primary = await tx.workout.findUnique({
    where: { id: copy.duplicateOf, userId: copy.userId, isDuplicate: false }
  })
  if (!primary) return
  const data = correctCopiedLoad(primary, copy)
  if (!data) return
  await tx.workout.update({ where: { id: primary.id }, data })
  await discardResultsOfOldLoad(primary, data, tx)
  return primary.date
}

const digest = (value: unknown) =>
  createHash('sha256')
    .update(JSON.stringify(value ?? null))
    .digest('hex')
    .slice(0, 16)
const entryValue = (row: Row, field: EntryField) =>
  field === 'notes' ? noteText(row.notes) : (row[field] ?? null)
/** Whether the workout still has the value that a merge moved there. */
const holdsEntry = (row: Row, field: EntryField, entry: MovedEntry) =>
  entry.value === digest(entryValue(row, field)) &&
  (field === 'notes' || !!row.manuallyEditedFields?.includes(field))

/** A workout that the athlete logged holds what they entered, also where no edit marked it. */
const isLogged = (row: Row, field: (typeof ENTRY_FIELDS)[number]) =>
  row.source === 'manual' && !!row[field]

/**
 * Whether the entry of `donor` followed the one of the hidden `receiver`: a merge had moved either to
 * the other workout, and the athlete went on from there.
 */
function isNewerEntry(donor: Row, receiver: Row, field: EntryField) {
  const received = readRecord(receiver).entries?.[field]
  const given = readRecord(donor).entries?.[field]
  return (
    !!receiver.isDuplicate &&
    (given?.from === receiver.id ||
      !!given?.via.includes(receiver.id) ||
      (!!received && holdsEntry(receiver, field, received)))
  )
}

/**
 * The title, description, rating and note that the athlete entered on a copy which was visible
 * until now, for the workout that takes its place. What the athlete entered on that one itself
 * stays, unless the entry of the copy followed it. `donors` is for `mergeRecord`. Without
 * `withLogged`, a logged workout among the copies gives only what an edit marked.
 */
export function findOwnEntries(
  receiver: Row,
  copies: Row[],
  marks = receiver.manuallyEditedFields,
  { withLogged = true } = {}
) {
  const data: Partial<
    Pick<Workout, EntryField | 'sessionRpe' | 'notesUpdatedAt' | 'manuallyEditedFields'>
  > = {}
  const donors: Partial<Record<EntryField, Row>> = {}
  const visible = copies.filter((copy) => !copy.isDuplicate && copy.id !== receiver.id)

  for (const field of ENTRY_FIELDS) {
    const isOwn = Boolean(marks?.includes(field)) || isLogged(receiver, field)
    // Merges of before did not record what they moved: an edit came after a hidden, only logged value
    const isOnlyLogged = !!receiver.isDuplicate && !marks?.includes(field)
    const canGive = (copy: Row) =>
      copy[field] !== undefined &&
      (!isOwn ||
        isNewerEntry(copy, receiver, field) ||
        (isOnlyLogged && !!copy.manuallyEditedFields?.includes(field)))
    // An edit comes before what was only logged
    const donor =
      visible.find((copy) => copy.manuallyEditedFields?.includes(field) && canGive(copy)) ??
      (withLogged ? visible.find((copy) => isLogged(copy, field) && canGive(copy)) : undefined)
    if (!donor || (isOwn && entryValue(donor, field) === entryValue(receiver, field))) continue
    donors[field] = donor
    Object.assign(data, { [field]: donor[field] })
  }
  const marked = Object.keys(donors)
  if (donors.rpe) data.sessionRpe = getSessionRpe(data.rpe, receiver.durationSec ?? 0)
  if (marked.length) data.manuallyEditedFields = [...new Set([...(marks ?? []), ...marked])]

  // A note that was removed there since is gone here too
  const ownNote = noteText(receiver.notes)
  const noted = visible.find((copy) =>
    ownNote ? isNewerEntry(copy, receiver, 'notes') : noteText(copy.notes)
  )
  if (noted && noteText(noted.notes) !== ownNote) {
    donors.notes = noted
    data.notes = noted.notes ?? null
    data.notesUpdatedAt = noted.notesUpdatedAt ?? null
  }
  // The analysis reads the rating. A first note changes nothing about it, as when one is written.
  const isAnalyzed = Boolean(donors.rpe || donors.feel || (donors.notes && ownNote))
  return { data, donors, isAnalyzed }
}

function movedEntry(receiver: Row, field: EntryField, donor: Row): MovedEntry | undefined {
  const passedOn = readRecord(donor).entries?.[field]
  const from = passedOn && holdsEntry(donor, field, passedOn) ? passedOn.from : donor.id
  // It comes back to the workout where the athlete entered it
  if (from === receiver.id) return undefined
  const replaced = readRecord(receiver).entries?.[field]
  // What a merge had moved here is not this workout's own
  const own =
    replaced && holdsEntry(receiver, field, replaced)
      ? replaced
      : {
          ...(field === 'rpe' && { sessionDurationSec: receiver.durationSec }),
          before: {
            [field]: receiver[field] ?? null,
            ...(field === 'rpe' && { sessionRpe: receiver.sessionRpe ?? null }),
            ...(field === 'notes' && {
              notesUpdatedAt: receiver.notesUpdatedAt
                ? new Date(receiver.notesUpdatedAt).toISOString()
                : null
            })
          },
          wasEdited: !!receiver.manuallyEditedFields?.includes(field)
        }
  const path = [...(passedOn ? [...passedOn.via, passedOn.from] : []), donor.id]
  const via = [...new Set(path)].filter((id) => id !== receiver.id)
  return { ...own, from, via, value: digest(entryValue(donor, field)) }
}

/**
 * The record to write with a merge that moves the load, the planned workout or entries of a copy to
 * `receiver`, given the values before the merge and the `update` it writes.
 */
export function mergeRecord(
  receiver: Row,
  update: Record<string, any>,
  donors: { load?: Row; measuredLoad?: Row; plan?: Row; entries?: Partial<Record<EntryField, Row>> }
): { customMetrics?: Prisma.InputJsonValue } {
  const record = { ...readRecord(receiver) }
  const { plan } = donors
  const load = donors.load ?? donors.measuredLoad
  if (load && update.tss != null) {
    // A donor that got the load from another copy passes on whose it is
    const earlier = readRecord(load).load
    record.load = {
      ...(!donors.load && { measured: true }),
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
  if (donors.entries && Object.keys(donors.entries).length > 0) {
    record.entries = { ...record.entries }
    for (const [key, donor] of Object.entries(donors.entries)) {
      const field = key as EntryField
      const entry = movedEntry(receiver, field, donor)
      if (entry) record.entries[field] = entry
      else Reflect.deleteProperty(record.entries, field)
    }
  }
  if (!record.load && !record.plan && !record.entries) return {}
  return { customMetrics: withRecord(receiver, record) }
}

/**
 * What a correction of a merged entry changes on `visible`, the activity that shows it: the values
 * that it still has from that entry. Where another merge lies on top, `copies` still say that the
 * value was passed on, and it stays. Null when nothing changes.
 */
export function followCorrectedEntry(visible: Row, entry: Row, copies: Row[]) {
  const record = { ...readRecord(visible) }
  const data: Record<string, any> = {}
  let fields = visible.manuallyEditedFields ?? []
  const passedOn = copies.filter((copy) => copy.id !== entry.id).map(readRecord)

  const { load } = record
  if (load && !load.measured && load.from === entry.id && holdsLoad(visible, load)) {
    if (!passedOn.some((other) => other.load?.from === entry.id)) {
      if (!hasEditedTss(entry)) {
        // The entry states no load any more: the activity counts with its own again
        fields = [...fields.filter((field) => !LOAD_FIELDS.includes(field)), ...load.before.marks]
        Object.assign(data, {
          tss: load.before.tss,
          trainingLoad: load.before.trainingLoad,
          manuallyEditedFields: fields
        })
        record.load = undefined
      } else if (entry.tss !== load.tss) {
        const next = { tss: entry.tss!, trainingLoad: entry.trainingLoad ?? null }
        Object.assign(data, next)
        record.load = { ...load, ...next }
      }
    }
  }

  const entries = { ...record.entries }
  for (const [key, moved] of Object.entries(entries)) {
    const field = key as EntryField
    const isLayered =
      moved.via.some((id) => id !== entry.id) ||
      passedOn.some((other) => other.entries?.[field]?.from === entry.id)
    if (moved.from !== entry.id || isLayered || !holdsEntry(visible, field, moved)) continue
    const value = digest(entryValue(entry, field))
    if (value === moved.value) continue
    Object.assign(data, { [field]: entry[field] ?? null })
    if (field === 'rpe') data.sessionRpe = getSessionRpe(entry.rpe, visible.durationSec ?? 0)
    if (field === 'notes') data.notesUpdatedAt = entry.notesUpdatedAt ?? null
    entries[field] = { ...moved, value }
  }

  if (Object.keys(data).length === 0) return null
  return { ...data, customMetrics: withRecord(visible, { ...record, entries }) }
}

/**
 * Before `deletedId` is deleted, the first of its copies that got a value from it becomes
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
  const heirs: { load?: string; plan?: string } & Partial<Record<EntryField, string>> = {}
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
    const entries = { ...record.entries }
    let isEntryMoved = false
    for (const [key, entry] of Object.entries(entries)) {
      const field = key as EntryField
      if (entry.from !== deletedId) continue
      isEntryMoved = true
      if (heirs[field]) entries[field] = { ...entry, from: heirs[field] }
      else {
        Reflect.deleteProperty(entries, field)
        if (holdsEntry(row, field, entry)) heirs[field] = row.id
      }
    }
    if (record.load === load && record.plan === plan && !isEntryMoved) continue
    record.entries = entries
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
    select: { type: true, title: true, completionStatus: true }
  })
  if (!plan || plan.completionStatus === 'SKIPPED') return false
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
    const { load, plan, entries = {} } = readRecord(row)
    const isLoadParted = !!load && isParted(row, load.from)
    const isPlanParted = !!plan && isParted(row, plan.from)
    const partedEntries = Object.entries(entries).filter(([, entry]) => isParted(row, entry.from))
    if (!isLoadParted && !isPlanParted && partedEntries.length === 0) continue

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

    const keptEntries = { ...entries }
    let isAnalyzedReturned = false
    for (const [key, entry] of partedEntries) {
      const field = key as EntryField
      Reflect.deleteProperty(keptEntries, field)
      // An entry that the athlete changed since then is this workout's own
      if (!holdsEntry(row, field, entry)) continue
      if (!entry.wasEdited) fields = fields.filter((mark) => mark !== field)
      Object.assign(data, entry.before, { manuallyEditedFields: fields })
      if (
        field === 'rpe' &&
        data.rpe &&
        entry.sessionDurationSec != null &&
        entry.sessionDurationSec !== row.durationSec
      ) {
        data.sessionRpe = getSessionRpe(data.rpe, row.durationSec ?? 0)
      }
      if (field !== 'title' && field !== 'description') isAnalyzedReturned = true
    }

    await tx.workout.update({
      where: { id: row.id },
      data: {
        ...data,
        customMetrics: withRecord(row, {
          entries: keptEntries,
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
    if (isAnalyzedReturned) await workoutRepository.markAnalysisOutdated(row.id, undefined, tx)
    if (restoredLoad || isPlanReturned) dates.push(row.date)
  }
  return dates
}
