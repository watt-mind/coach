import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { Prisma, type PersonalBest, type PrismaClient } from '@prisma/client'
import { MERGED_VALUE_FIELDS } from '../../server/utils/services/deduplicationService'

const FORMAT_VERSION = 1
/** Deduplication links a workout to a planned one of about the same day. */
const PLANNED_WINDOW_MS = 2 * 24 * 60 * 60 * 1000

export type Link = { id: string; isDuplicate: boolean; duplicateOf: string | null }
type Owner = { id: string; workoutId: string; content?: string }

/** What a step can write to a workout besides its link. */
const VALUE_FIELDS = [
  ...MERGED_VALUE_FIELDS,
  'tssEstimate',
  'hrLoad',
  'completenessScore',
  'plannedWorkoutId',
  'autoLinkDisabledAt',
  'aiAnalysisStatus'
] as const
const WORKOUT_SELECT = {
  id: true,
  date: true,
  isDuplicate: true,
  duplicateOf: true,
  ...(Object.fromEntries(VALUE_FIELDS.map((field) => [field, true])) as Record<
    (typeof VALUE_FIELDS)[number],
    true
  >)
} satisfies Prisma.WorkoutSelect
const OWNER_SELECT = { id: true, workoutId: true } as const
/** Values that opening the workout's page can calculate again. */
const CALCULATED_STREAM_FIELDS = [
  'workoutId',
  'updatedAt',
  'hrZoneTimes',
  'powerZoneTimes',
  'lapSplits',
  'paceZones',
  'pacingStrategy',
  'surges',
  'avgPacePerKm',
  'paceVariability'
]
const PLANNED_SELECT = { id: true, completed: true, completionStatus: true } as const

type UndoHeader = { type: 'header'; version: number; isProd: boolean; createdAt: string }
type State = Awaited<ReturnType<typeof readState>>
type StoredState = { [K in keyof State]: State[K] }

type StartLine = { type: 'step'; userId: string; links: Link[]; before: StoredState }
type DoneLine = { type: 'done'; after: StoredState }

/** One step of the repair. Without `after` the run was stopped before it could save that. */
export type UndoStep = Omit<StartLine, 'type'> & { after?: StoredState }

/**
 * Everything a step can change. `recordTypes` keeps the records comparable after they moved to
 * another workout. A transaction has one connection, so its queries run one after another
 * (`inTurn`).
 */
async function readState(
  prisma: PrismaClient | Prisma.TransactionClient,
  userId: string,
  ids: string[],
  { recordTypes, inTurn = false }: { recordTypes?: string[]; inTurn?: boolean } = {}
) {
  const where = { workoutId: { in: ids } }
  const orderBy = { id: 'asc' } as const
  const workouts = await prisma.workout.findMany({
    where: { id: { in: ids } },
    select: WORKOUT_SELECT,
    orderBy
  })
  const times = workouts.map((w) => new Date(w.date).getTime())
  const isAround = times.length > 0 && {
    date: {
      gte: new Date(Math.min(...times) - PLANNED_WINDOW_MS),
      lte: new Date(Math.max(...times) + PLANNED_WINDOW_MS)
    }
  }
  // A sync that loads streams again keeps the row, so its id does not tell
  const loadStreams = () => prisma.$queryRaw<Owner[]>`
    SELECT id, "workoutId", md5((to_jsonb(s) - ${CALCULATED_STREAM_FIELDS}::text[])::text) AS content
    FROM "WorkoutStream" s WHERE "workoutId" = ANY(${ids}) ORDER BY id`
  const loadStreamsV2 = () => prisma.$queryRaw<Owner[]>`
    SELECT id, "workoutId", md5((to_jsonb(s) - ${CALCULATED_STREAM_FIELDS}::text[])::text) AS content
    FROM "WorkoutStreamV2" s WHERE "workoutId" = ANY(${ids}) ORDER BY id`
  const loadExercises = (): Promise<Owner[]> =>
    prisma.workoutExercise.findMany({ where, select: OWNER_SELECT, orderBy })
  const loadRecords = () =>
    prisma.personalBest.findMany({
      where: { userId, ...(recordTypes ? { type: { in: recordTypes } } : where) },
      orderBy
    })
  const loadPlannedWorkouts = () =>
    prisma.plannedWorkout.findMany({
      where: {
        userId,
        OR: [
          { id: { in: workouts.flatMap((w) => w.plannedWorkoutId ?? []) } },
          ...(isAround ? [isAround] : [])
        ]
      },
      select: { ...PLANNED_SELECT, completedWorkouts: { select: { id: true } } },
      orderBy
    })
  const loadCopies = () =>
    prisma.workout.findMany({
      where: { duplicateOf: { in: ids }, id: { notIn: ids } },
      select: { id: true }
    })

  const [streams, streamsV2, exercises, records, plannedWorkouts, copies] = inTurn
    ? [
        await loadStreams(),
        await loadStreamsV2(),
        await loadExercises(),
        await loadRecords(),
        await loadPlannedWorkouts(),
        await loadCopies()
      ]
    : await Promise.all([
        loadStreams(),
        loadStreamsV2(),
        loadExercises(),
        loadRecords(),
        loadPlannedWorkouts(),
        loadCopies()
      ])
  return {
    workouts,
    streams,
    streamsV2,
    exercises,
    records,
    plannedWorkouts: plannedWorkouts.map(({ completedWorkouts: _, ...plan }) => plan),
    /** Workouts linked to each plan, by plan id. */
    planLinks: Object.fromEntries(
      plannedWorkouts.map((plan) => [plan.id, plan.completedWorkouts.map((w) => w.id)])
    ),
    otherCopyIds: copies.map((w) => w.id)
  }
}

/** Without a complete undo file the repair must not go on. */
export class UndoFileError extends Error {}

/** Saves the state before and after each step to a file that only this user can read. */
export class UndoFile {
  constructor(
    readonly path: string,
    isProd: boolean,
    private readonly retryDelaysMs = [1000, 5000, 15_000, 30_000]
  ) {
    const header: UndoHeader = {
      type: 'header',
      version: FORMAT_VERSION,
      isProd,
      createdAt: new Date().toISOString()
    }
    mkdirSync(dirname(path), { recursive: true })
    // Never over the file of an earlier run
    writeFileSync(path, `${JSON.stringify(header)}\n`, { flag: 'wx', mode: 0o600 })
  }

  private append(line: StartLine | DoneLine) {
    try {
      appendFileSync(this.path, `${JSON.stringify(line)}\n`, { flush: true })
    } catch (error) {
      throw new UndoFileError('The undo file could not be written.', { cause: error })
    }
  }

  /**
   * Runs a step between saving the state before and after it. `links` are the ones it sets, `ids`
   * all workouts it can change.
   */
  async record<T>(
    prisma: PrismaClient,
    userId: string,
    ids: string[],
    links: Link[],
    run: () => Promise<T>
  ): Promise<T> {
    const before = await readState(prisma, userId, ids)
    this.append({ type: 'step', userId, links, before })
    const outcome = await run().then(
      (value) => ({ value }),
      (error: unknown) => ({ error })
    )
    this.append({ type: 'done', after: await this.readAfter(prisma, userId, ids, before) })
    if ('error' in outcome) throw outcome.error
    return outcome.value
  }

  /** A short loss of the connection must not leave a step without the state after it. */
  private async readAfter(prisma: PrismaClient, userId: string, ids: string[], before: State) {
    const recordTypes = before.records.map((record) => record.type)
    for (let attempt = 1; ; attempt++) {
      try {
        return await readState(prisma, userId, ids, { recordTypes })
      } catch (error) {
        if (attempt > this.retryDelaysMs.length) {
          throw new UndoFileError('The state after a step could not be read.', { cause: error })
        }
        await new Promise((resolve) => setTimeout(resolve, this.retryDelaysMs[attempt - 1]))
      }
    }
  }
}

export function readUndoFile(path: string): { isProd: boolean; steps: UndoStep[] } {
  const lines = readFileSync(path, 'utf8').split('\n')
  // Steps start only after their line is complete
  if (lines.pop()) console.log('The last line is incomplete and is left out.')
  const [header, ...rest] = lines.map((line) => JSON.parse(line)) as [
    UndoHeader,
    ...Array<StartLine | DoneLine>
  ]
  if (header?.type !== 'header' || header.version !== FORMAT_VERSION) {
    throw new Error('This is not an undo file of this command.')
  }
  const steps: UndoStep[] = []
  for (const line of rest) {
    if (line.type === 'step') {
      const { type: _type, ...step } = line
      steps.push(step)
    } else {
      steps.at(-1)!.after = line.after
    }
  }
  return { isProd: header.isProd, steps }
}

const isSameLink = (a: Link | undefined, b: Link | undefined) =>
  Boolean(a && b) && a!.isDuplicate === b!.isDuplicate && a!.duplicateOf === b!.duplicateOf

/** Compares values from the file, where dates are texts, with values from the database. */
const isSame = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** Compares rows by the fields in the file, because an older one can have fewer. */
const isSameAsSaved = (rows: object[], saved: object[]) =>
  rows.length === saved.length &&
  saved.every((old, index) => {
    const row = rows[index] as Record<string, unknown>
    return isSame(Object.fromEntries(Object.keys(old).map((key) => [key, row[key]])), old)
  })

const UNSAVED_PARTS = [
  'workouts',
  'streams',
  'streamsV2',
  'exercises',
  'records',
  'plannedWorkouts'
] as const

/** `partly`: the links only, because the run was stopped before it saved the state after the step. */
export type RestoreOutcome = 'restored' | 'partly' | 'already' | 'changed'

/**
 * Puts back what the steps changed. The links of a step are restored together, and only if
 * nothing else changed them since. Any other value is restored if it is still the one that the
 * step left, so that later syncs and changes by the athlete stay.
 */
export class Restorer {
  /** Links that a dry run would have restored by now. */
  private readonly simulated = new Map<string, Link>()

  constructor(
    private readonly prisma: PrismaClient,
    private readonly apply: boolean
  ) {}

  /** Call it for the last step first, because a later step can build on an earlier one. */
  restore(step: UndoStep): Promise<RestoreOutcome> {
    return this.prisma.$transaction((tx) => this.restoreIn(tx, step), {
      timeout: 30_000,
      maxWait: 30_000
    })
  }

  private async restoreIn(tx: Prisma.TransactionClient, step: UndoStep): Promise<RestoreOutcome> {
    const { before, after } = step
    const ids = before.workouts.map((w) => w.id)
    // Locked, so that no sync changes a workout between the checks and the writes
    await tx.$queryRaw`SELECT id FROM "Workout" WHERE id = ANY(${ids}) ORDER BY id FOR UPDATE`
    const current = await readState(tx, step.userId, ids, {
      recordTypes: before.records.map((record) => record.type),
      inTurn: true
    })
    const currentById = new Map(current.workouts.map((w) => [w.id, w]))
    const linkNow = (id: string) => this.simulated.get(id) ?? currentById.get(id)
    const linksAfter = new Map(step.links.map((link) => [link.id, link]))

    const isUntouched = before.workouts.every((w) => isSameLink(linkNow(w.id), w))
    if (!isUntouched) {
      if (!before.workouts.every((w) => isSameLink(linkNow(w.id), linksAfter.get(w.id) ?? w))) {
        return 'changed'
      }
      // Copies that arrived since would disappear with the workout they are linked to
      const hides = before.workouts.filter((w) => w.isDuplicate && !linkNow(w.id)!.isDuplicate)
      const hiddenIds = hides.map((w) => w.id)
      const newCopies = await tx.workout.findMany({
        where: { duplicateOf: { in: hiddenIds }, id: { notIn: [...ids, ...before.otherCopyIds] } },
        select: { id: true, duplicateOf: true }
      })
      const isStillCopy = ({ id, duplicateOf }: { id: string; duplicateOf: string | null }) =>
        hiddenIds.includes((this.simulated.get(id) ?? { duplicateOf }).duplicateOf ?? '')
      if (newCopies.some(isStillCopy)) return 'changed'
    }
    // Repeating the restore of an incomplete step must not look complete
    const isComplete =
      after || UNSAVED_PARTS.every((part) => isSameAsSaved(current[part], before[part]))
    const outcome = !isComplete ? 'partly' : isUntouched ? 'already' : 'restored'
    if (!this.apply) {
      for (const { id, isDuplicate, duplicateOf } of before.workouts) {
        this.simulated.set(id, { id, isDuplicate, duplicateOf })
      }
      return outcome
    }

    await this.restoreWorkouts(tx, step, currentById)
    if (isUntouched || !after) return outcome
    await this.restorePlannedWorkouts(tx, before, after, current)
    await this.restoreOwners(tx, before, after, current)
    await this.restoreRecords(tx, step.userId, before, after, current)
    return 'restored'
  }

  private async restoreWorkouts(
    tx: Prisma.TransactionClient,
    { before, after }: UndoStep,
    currentById: Map<string, State['workouts'][number]>
  ) {
    const afterById = new Map(after?.workouts.map((w) => [w.id, w]))
    const plannedIds = before.workouts.flatMap((w) => w.plannedWorkoutId ?? [])
    const existing = await tx.plannedWorkout.findMany({
      where: { id: { in: plannedIds } },
      select: { id: true }
    })
    for (const old of before.workouts) {
      const now = currentById.get(old.id)
      if (!now) continue
      const left = afterById.get(old.id)
      const data: Record<string, unknown> = {
        isDuplicate: old.isDuplicate,
        duplicateOf: old.duplicateOf
      }
      for (const field of VALUE_FIELDS) {
        const isFromStep = left
          ? !isSame(left[field], old[field]) && isSame(now[field], left[field])
          : field === 'aiAnalysisStatus' && now[field] === 'SKIPPED_RESTORED'
        if (isFromStep) data[field] = old[field]
      }
      if (data.plannedWorkoutId && !existing.some((plan) => plan.id === data.plannedWorkoutId)) {
        data.plannedWorkoutId = null
      }
      await tx.workout.update({ where: { id: old.id }, data })
    }
  }

  private async restorePlannedWorkouts(
    tx: Prisma.TransactionClient,
    before: StoredState,
    after: StoredState,
    current: State
  ) {
    for (const old of before.plannedWorkouts) {
      const left = after.plannedWorkouts.find((plan) => plan.id === old.id)
      const now = current.plannedWorkouts.find((plan) => plan.id === old.id)
      if (!left || isSame(left, old) || !isSame(now, left)) continue
      // Another workout completed it since
      const linked = await tx.workout.findMany({
        where: { plannedWorkoutId: old.id },
        select: { id: true }
      })
      const wasLinked = (id: string) => before.planLinks[old.id]?.includes(id)
      if (!old.completed && linked.some((w) => !wasLinked(w.id))) continue
      const { id, ...data } = old
      await tx.plannedWorkout.updateMany({ where: { id }, data })
    }
  }

  /** Moves streams and exercises back, unless a sync has loaded them again for either workout. */
  private async restoreOwners(
    tx: Prisma.TransactionClient,
    before: StoredState,
    after: StoredState,
    current: State
  ) {
    const moveBack = async (
      table: 'streams' | 'streamsV2' | 'exercises',
      move: (ids: string[], workoutId: string) => Promise<unknown>
    ) => {
      const rowsNow = new Map(current[table].map((row) => [row.id, row]))
      const rowsAfter = new Map(after[table].map((row) => [row.id, row]))
      const savedIds = new Set(before[table].map((row) => row.id))
      for (const workoutId of new Set(before[table].map((row) => row.workoutId))) {
        const moved = before[table].filter(
          (row) =>
            row.workoutId === workoutId &&
            rowsAfter.has(row.id) &&
            rowsAfter.get(row.id)!.workoutId !== workoutId
        )
        if (moved.length === 0) continue
        const hasChanged =
          moved.some(({ id }) => !isSame(rowsNow.get(id), rowsAfter.get(id))) ||
          current[table].some((row) => row.workoutId === workoutId && !savedIds.has(row.id))
        if (hasChanged) {
          console.log(`  not moved back to ${workoutId}, loaded again since: ${table}`)
          continue
        }
        await move(
          moved.map((row) => row.id),
          workoutId
        )
      }
    }
    await moveBack('streams', (ids, workoutId) =>
      tx.workoutStream.updateMany({ where: { id: { in: ids } }, data: { workoutId } })
    )
    await moveBack('streamsV2', (ids, workoutId) =>
      tx.workoutStreamV2.updateMany({ where: { id: { in: ids } }, data: { workoutId } })
    )
    await moveBack('exercises', (ids, workoutId) =>
      tx.workoutExercise.updateMany({ where: { id: { in: ids } }, data: { workoutId } })
    )
  }

  private async restoreRecords(
    tx: Prisma.TransactionClient,
    userId: string,
    before: StoredState,
    after: StoredState,
    current: State
  ) {
    const ofType = (records: PersonalBest[], type: string) =>
      records.find((record) => record.type === type)
    const holderOf = (record: PersonalBest | undefined) =>
      record && [record.value, record.workoutId, record.date]
    for (const old of before.records) {
      const [left, now] = [after, current].map((state) => holderOf(ofType(state.records, old.type)))
      if (isSame(left, holderOf(old)) || !isSame(now, left)) continue
      const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, metadata, ...rest } = old
      const data = { ...rest, metadata: metadata ?? Prisma.DbNull }
      await tx.personalBest.upsert({
        where: { userId_type: { userId, type: old.type } },
        create: data,
        update: data
      })
    }
  }
}
