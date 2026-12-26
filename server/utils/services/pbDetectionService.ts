import { prisma as globalPrisma } from '../db'
import { findPeakEfforts } from '../interval-detection'
import { logger } from '@trigger.dev/sdk/v3'
import { workoutStreamRepository } from '../repositories/workoutStreamRepository'
import {
  RUN_DISTANCE_TYPE,
  isMisfiledRecord,
  parseSportRecordType,
  sportRecordType,
  withSportRecordTypes
} from '../../../shared/personal-best-types'

export interface PersonalBestCandidate {
  type: string
  category: 'RUN' | 'CYCLE' | 'SWIM' | 'OTHER'
  value: number
  unit: string
  label: string
  metadata?: any
}

/**
 * Imports bring workouts in any order, so an old one can beat the stored record many times over
 * without being an achievement of today. A week covers devices that sync late.
 */
const NEW_WORKOUT_MS = 7 * 24 * 60 * 60 * 1000

// For Power and Elevation, HIGHER is better. For Pace/Time (unit: 's'), LOWER is better.
function isBetter(candidate: { value: number; unit: string }, value: number) {
  return candidate.unit === 's' ? candidate.value < value : candidate.value > value
}

export function sportCategory(workoutType?: string | null): 'RUN' | 'CYCLE' | 'OTHER' {
  const type = (workoutType || '').toLowerCase()
  if (/motor|horse/.test(type)) return 'OTHER'
  if (/ride|bike|cycl/.test(type)) return 'CYCLE'
  return type.includes('run') ? 'RUN' : 'OTHER'
}

function recordSport(type: string) {
  return parseSportRecordType(type)?.sport ?? (RUN_DISTANCE_TYPE.test(type) ? 'RUN' : null)
}

function changedSport(type: string, workoutType?: string | null) {
  const sport = recordSport(type)
  return Boolean(workoutType && sport && sportCategory(workoutType) !== sport)
}

/** Whether the streams could hold an effort of this type, so that a missing one is really gone. */
function canSupport(type: string, streams: any) {
  if (!streams?.time?.length) return false
  if (parseSportRecordType(type)?.baseType.startsWith('POWER_')) return !!streams.watts?.length
  return RUN_DISTANCE_TYPE.test(type) && !!streams.distance?.length
}

export const pbDetectionService = {
  /**
   * Analyze a workout's streams to detect new Personal Bests
   */
  async detectPBs(workoutOrId: string | any, prismaOverride?: any) {
    const prisma = prismaOverride || globalPrisma
    let workout: any

    if (typeof workoutOrId === 'string') {
      workout = await prisma.workout.findUnique({
        where: { id: workoutOrId },
        include: {
          user: true
        }
      })
      if (workout) {
        workout.streams = await workoutStreamRepository.findByWorkoutId(workoutOrId)
      }
    } else {
      workout = workoutOrId
      // Ensure streams are loaded if passed as object
      if (!workout.streams && workout.id) {
        workout.streams = await workoutStreamRepository.findByWorkoutId(workout.id)
      }
    }

    if (!workout || !workout.streams || (!workout.user && !workout.userId)) {
      return null
    }

    const userId = workout.userId || workout.user?.id
    if (!userId) return null

    const candidates = this.collectCandidates(workout)
    await this.separateSports(userId, candidates, prisma)

    // 4. PROCESS CANDIDATES
    const achievements: any[] = []

    for (const candidate of candidates) {
      const isNewBest = await this.processCandidate(
        userId,
        workout.id,
        workout.date,
        candidate,
        prisma
      )
      if (isNewBest) {
        achievements.push(candidate)
      }
    }
    await this.rebuildOutdated(
      userId,
      workout.id,
      candidates,
      prisma,
      workout.streams,
      workout.type
    )

    return achievements
  },

  /**
   * Check a workout for records as soon as its streams are saved, AI analysis or not.
   * Imports run this for every workout, so only candidates that can change a record are
   * written. Never throws: ingestion must not fail over records.
   */
  async detectFromSavedStreams(workoutId: string, streams: any): Promise<void> {
    try {
      const workout = await globalPrisma.workout.findUnique({
        where: { id: workoutId },
        select: {
          userId: true,
          type: true,
          date: true,
          isDuplicate: true,
          elevationGain: true,
          averageHr: true,
          averageCadence: true,
          maxHr: true,
          maxCadence: true
        }
      })
      if (!workout || workout.isDuplicate) return

      const candidates = this.collectCandidates({ ...workout, streams })
      if (candidates.length === 0) {
        await this.rebuildOutdated(
          workout.userId,
          workoutId,
          candidates,
          undefined,
          streams,
          workout.type
        )
        return
      }
      await this.separateSports(workout.userId, candidates)

      const records = await globalPrisma.personalBest.findMany({
        where: { userId: workout.userId, type: { in: candidates.map((c) => c.type) } },
        select: { type: true, value: true, date: true, workoutId: true }
      })

      // Until the athlete's history was looked through, a stored record can be missing or too low.
      const user = await globalPrisma.user.findUnique({
        where: { id: workout.userId },
        select: { personalBestsBackfilledAt: true }
      })
      const isHistoryKnown = Boolean(user?.personalBestsBackfilledAt)

      for (const candidate of candidates) {
        const record = records.find((r) => r.type === candidate.type)
        const cannotChange =
          record &&
          record.workoutId !== workoutId &&
          !isBetter(candidate, record.value) &&
          !(candidate.value === record.value && workout.date < record.date)
        if (cannotChange) continue
        await this.processCandidate(
          workout.userId,
          workoutId,
          workout.date,
          candidate,
          undefined,
          isHistoryKnown
        )
      }
      await this.rebuildOutdated(
        workout.userId,
        workoutId,
        candidates,
        undefined,
        streams,
        workout.type
      )
    } catch (error) {
      console.error('[PBDetection] Failed to check a saved workout for personal bests', {
        workoutId,
        error
      })
    }
  },

  /**
   * Best efforts a single workout (with streams loaded) has to offer
   */
  collectCandidates(workout: any): PersonalBestCandidate[] {
    const candidates: PersonalBestCandidate[] = []
    const category = sportCategory(workout.type)

    const commonMetadata = {
      avgHr: workout.averageHr,
      avgCadence: workout.averageCadence,
      maxHr: workout.maxHr,
      maxCadence: workout.maxCadence
    }

    // 1. POWER PEAKS (Cycling or Running with Power)
    if (
      workout.streams.watts &&
      Array.isArray(workout.streams.watts) &&
      Array.isArray(workout.streams.time)
    ) {
      const powerPeaks = findPeakEfforts(
        workout.streams.time as number[],
        workout.streams.watts as number[],
        'power'
      )

      for (const peak of powerPeaks) {
        candidates.push({
          type: sportRecordType(`POWER_${peak.duration_label.toUpperCase()}`, category),
          category,
          value: peak.value,
          unit: 'W',
          label: `Peak ${peak.duration_label} ${category === 'RUN' ? 'Running ' : ''}Power`,
          metadata: commonMetadata
        })
      }
    }

    // 2. RUNNING PACE PEAKS (Distance-based)
    if (
      category === 'RUN' &&
      workout.streams.distance &&
      Array.isArray(workout.streams.distance) &&
      Array.isArray(workout.streams.time)
    ) {
      const pacePBs = this.findFastestDistanceSegments(
        workout.streams.time as number[],
        workout.streams.distance as number[]
      )
      pacePBs.forEach((p) => (p.metadata = commonMetadata))
      candidates.push(...pacePBs)
    }

    // 3. ELEVATION PEAKS
    if (workout.elevationGain && workout.elevationGain > 0) {
      candidates.push({
        type: sportRecordType('ELEVATION_GAIN', category),
        category,
        value: workout.elevationGain,
        unit: 'm',
        label: 'Max Elevation Gain',
        metadata: commonMetadata
      })
    }

    return candidates
  },

  /**
   * Make room for the candidates in accounts whose records are older than the types per sport.
   * A record of another sport under a cycling type moves to the type of its sport, and the best
   * ride takes its place. Earlier efforts that lost against another sport are looked up once.
   */
  async separateSports(
    userId: string,
    candidates: PersonalBestCandidate[],
    prismaOverride?: any
  ): Promise<void> {
    const prisma = prismaOverride || globalPrisma
    const types = candidates.map((candidate) => candidate.type)
    const baseTypes = types.flatMap((type) => parseSportRecordType(type)?.baseType ?? [])
    if (baseTypes.length === 0) return

    const records: { type: string; category: string }[] = await prisma.personalBest.findMany({
      where: { userId, type: { in: [...new Set([...baseTypes, ...types])] } },
      select: { type: true, category: true }
    })
    const misfiled = records.filter(isMisfiledRecord).map((record) => record.type)
    if (misfiled.length > 0) await this.moveMisfiledRecords(userId, misfiled, prisma)

    const stored = new Set(
      [...records, ...withSportRecordTypes(records)].map((record) => record.type)
    )
    const unseen = types.filter((type) => {
      const parsed = parseSportRecordType(type)
      return parsed && parsed.sport !== 'CYCLE' && !stored.has(type) && stored.has(parsed.baseType)
    })
    if (unseen.length === 0) return
    // Without this date, the next athlete profile read goes through all workouts anyway.
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { personalBestsBackfilledAt: true }
    })
    if (user?.personalBestsBackfilledAt) await this.rebuildPBs(userId, unseen)
  },

  /**
   * Move records of other sports from the given cycling types to the types of their sport, then
   * work the cycling types out from all rides. Returns false when that has to be repeated.
   */
  async moveMisfiledRecords(
    userId: string,
    types: string[],
    prismaOverride?: any
  ): Promise<boolean> {
    const prisma = prismaOverride || globalPrisma
    const { vacated, backfilledAt } = await prisma.$transaction(async (tx: any) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`personal-bests:${userId}`}))`
      const records = await tx.personalBest.findMany({
        where: { userId, type: { in: types } },
        select: {
          id: true,
          type: true,
          category: true,
          value: true,
          unit: true,
          workout: { select: { type: true } }
        }
      })
      const vacated: string[] = []
      for (const record of records.filter(isMisfiledRecord)) {
        // Some cycling workouts were not recognized as such.
        const category = record.workout ? sportCategory(record.workout.type) : record.category
        const type = sportRecordType(record.type, category)
        if (type !== record.type) {
          vacated.push(record.type)
          const current = await tx.personalBest.findUnique({
            where: { userId_type: { userId, type } }
          })
          if (current && !isBetter(record, current.value)) {
            await tx.personalBest.delete({ where: { id: record.id } })
            continue
          }
          if (current) await tx.personalBest.delete({ where: { id: current.id } })
        }
        await tx.personalBest.update({ where: { id: record.id }, data: { type, category } })
      }
      if (vacated.length === 0) return { vacated, backfilledAt: null }

      // If the process stops before the types are worked out, the next profile read does it.
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { personalBestsBackfilledAt: true }
      })
      await tx.user.update({ where: { id: userId }, data: { personalBestsBackfilledAt: null } })
      return { vacated, backfilledAt: user?.personalBestsBackfilledAt ?? null }
    })
    const isRebuilt = await this.rebuildPBs(userId, vacated)
    if (isRebuilt && backfilledAt) {
      await prisma.user.update({
        where: { id: userId },
        data: { personalBestsBackfilledAt: backfilledAt }
      })
    }
    return isRebuilt
  },

  /**
   * Remove the records set by a workout that is about to be deleted. Run it in the
   * same transaction as the delete (the foreign key nulls the link afterwards),
   * then pass the result to rebuildPBs.
   */
  async removeForWorkout(userId: string, workoutId: string, prisma: any): Promise<string[]> {
    const where = { userId, workoutId }
    const records = await prisma.personalBest.findMany({
      where,
      select: { type: true, category: true }
    })
    if (records.length === 0) return []
    await prisma.personalBest.deleteMany({ where })
    return records.flatMap((record: { type: string; category: string }) =>
      isMisfiledRecord(record)
        ? [record.type, sportRecordType(record.type, record.category)]
        : [record.type]
    )
  },

  /**
   * Work out again the records that name this workout with a better value than it has now,
   * because its streams were corrected or the value came from a merged copy, or an effort its
   * streams no longer cover. Another workout may hold the record then.
   */
  async rebuildOutdated(
    userId: string,
    workoutId: string,
    candidates: PersonalBestCandidate[],
    prismaOverride?: any,
    streams?: any,
    workoutType?: string | null
  ): Promise<void> {
    const prisma = prismaOverride || globalPrisma
    const records = await prisma.personalBest.findMany({
      where: { userId, workoutId },
      select: { type: true, value: true }
    })
    const outdated = records
      .filter((record: { type: string; value: number }) => {
        const candidate = candidates.find((c) => c.type === record.type)
        if (!candidate)
          return changedSport(record.type, workoutType) || canSupport(record.type, streams)
        return candidate.value !== record.value && !isBetter(candidate, record.value)
      })
      .map((record: { type: string }) => record.type)
    if (outdated.length === 0) return

    await prisma.personalBest.deleteMany({ where: { userId, workoutId, type: { in: outdated } } })
    await this.rebuildPBs(userId, outdated)
  },

  /**
   * Remove the records that a merge moved to a workout that has nothing to show for them: no
   * power or distance stream, or no climbing. The copy that held the effort no longer counts.
   * Returns the types to work out again. Never throws: the merge already happened.
   */
  async removeUnsupported(userId: string, workoutId: string): Promise<string[]> {
    try {
      const where = { userId, workoutId }
      const records = await globalPrisma.personalBest.findMany({ where, select: { type: true } })
      if (records.length === 0) return []

      const streams = await workoutStreamRepository.findByWorkoutId(workoutId)
      const workout = await globalPrisma.workout.findUnique({
        where: { id: workoutId },
        select: { elevationGain: true }
      })
      const types = records
        .map((record) => record.type)
        .filter((type) => {
          const baseType = parseSportRecordType(type)?.baseType
          if (baseType === 'ELEVATION_GAIN') return !workout?.elevationGain
          const isStreamType = baseType?.startsWith('POWER_') || RUN_DISTANCE_TYPE.test(type)
          return isStreamType && !canSupport(type, streams)
        })
      if (types.length > 0) {
        await globalPrisma.personalBest.deleteMany({ where: { ...where, type: { in: types } } })
      }
      return types
    } catch (error) {
      console.error('[PBDetection] Failed to check the records of a merged workout', {
        workoutId,
        error
      })
      return []
    }
  },

  /** Work those records out again. This reads all workouts, so requests leave it to the worker. */
  async rebuildUnsupported(userId: string, workoutId: string): Promise<void> {
    const types = await this.removeUnsupported(userId, workoutId)
    if (types.length > 0) await this.rebuildPBs(userId, types)
  },

  /** Work the records of a workout out again after an edit of its sport or climbing. */
  async reconcileWorkout(userId: string, workoutId: string): Promise<void> {
    try {
      const types = await this.removeForWorkout(userId, workoutId, globalPrisma)
      await this.rebuildPBs(userId, types)
      await this.detectPBs(workoutId)
    } catch (error) {
      console.error('[PBDetection] Failed to update the records of an edited workout', {
        workoutId,
        error
      })
    }
  },

  /**
   * Recompute the given record types from the remaining workouts. A type that no
   * workout supports stays cleared. Never throws: the deletion already happened. Returns
   * whether it worked.
   */
  async rebuildPBs(userId: string, types: string[]): Promise<boolean> {
    if (types.length === 0) return true
    try {
      const needed = new Map<string, Set<'time' | 'watts' | 'distance'>>()
      for (const type of types) {
        const sport = recordSport(type)
        if (!sport) continue
        const record = parseSportRecordType(type)
        const pace = !record
        const fields = needed.get(sport) ?? new Set<'time' | 'watts' | 'distance'>()
        if (pace || record?.baseType.startsWith('POWER_')) {
          fields.add('time')
          fields.add(pace ? 'distance' : 'watts')
        }
        needed.set(sport, fields)
      }
      if (!needed.size) return true
      const workouts = await globalPrisma.workout.findMany({
        where: { userId, isDuplicate: false },
        orderBy: { date: 'asc' },
        select: {
          id: true,
          type: true,
          date: true,
          elevationGain: true,
          averageHr: true,
          averageCadence: true,
          maxHr: true,
          maxCadence: true
        }
      })

      const best = new Map<
        string,
        { candidate: PersonalBestCandidate; workoutId: string; date: Date }
      >()
      for (const [sport, fields] of needed) {
        const eligible = workouts.filter((w) => sportCategory(w.type) === sport)
        for (let i = 0; i < eligible.length; i += 100) {
          const batch = eligible.slice(i, i + 100)
          const ids = batch.map((w) => w.id)
          const streams = fields.size
            ? await workoutStreamRepository.findSeriesByWorkoutIds(ids, [...fields], {
                numericJson: true
              })
            : await workoutStreamRepository.findManyByWorkoutIds(ids, { fields: [] })
          let lastYieldAt = Date.now()
          for (let idx = 0; idx < batch.length; idx++) {
            const workout = batch[idx]!
            const workoutStreams = streams.get(workout.id)
            if (!workoutStreams) continue
            for (const candidate of this.collectCandidates({
              ...workout,
              streams: workoutStreams
            })) {
              if (!types.includes(candidate.type)) continue
              const current = best.get(candidate.type)?.candidate
              if (!current || isBetter(candidate, current.value)) {
                best.set(candidate.type, { candidate, workoutId: workout.id, date: workout.date })
              }
            }
            // Yield periodically so long PB rebuilds across hundreds of workouts do not block
            // heartbeats, health checks, or Redis I/O on the shared worker event loop.
            if (idx + 1 < batch.length && ((idx + 1) % 5 === 0 || Date.now() - lastYieldAt >= 20)) {
              await new Promise<void>((resolve) => setImmediate(resolve))
              lastYieldAt = Date.now()
            }
          }
        }
      }
      for (const { candidate, workoutId, date } of best.values()) {
        // Restoring an older effort is not a new achievement: no history entry.
        await this.processCandidate(userId, workoutId, date, candidate, undefined, false)
      }
      return true
    } catch (error) {
      console.error('[PBDetection] Failed to rebuild personal bests:', error)
      // Let the next athlete profile read backfill them instead.
      await globalPrisma.user
        .update({ where: { id: userId }, data: { personalBestsBackfilledAt: null } })
        .catch(() => {})
      return false
    }
  },

  /**
   * Backfill all personal bests for a user in memory across 100-workout batches and
   * persist only the final winning record per type.
   */
  async backfillUserPBs(userId: string, prismaOverride?: any): Promise<number> {
    const prisma = prismaOverride || globalPrisma
    const workouts = await prisma.workout.findMany({
      where: {
        userId,
        isDuplicate: false,
        OR: [{ streams: { isNot: null } }, { streamsV2: { isNot: null } }]
      },
      orderBy: { date: 'asc' },
      select: {
        id: true,
        userId: true,
        type: true,
        date: true,
        elevationGain: true,
        averageHr: true,
        averageCadence: true,
        maxHr: true,
        maxCadence: true
      }
    })
    if (workouts.length === 0) return 0

    let existingRecords: Array<{
      type: string
      category: string
      value: number
      workoutId: string | null
    }> = await prisma.personalBest.findMany({
      where: { userId },
      select: { type: true, category: true, value: true, workoutId: true }
    })

    const misfiled = existingRecords.filter(isMisfiledRecord).map((record) => record.type)
    if (misfiled.length > 0) {
      await this.moveMisfiledRecords(userId, misfiled, prisma)
      existingRecords = await prisma.personalBest.findMany({
        where: { userId },
        select: { type: true, category: true, value: true, workoutId: true }
      })
    }

    const existingByWorkout = new Map<
      string,
      Array<{ type: string; category: string; value: number; workoutId: string | null }>
    >()
    for (const record of existingRecords) {
      if (!record.workoutId) continue
      const list = existingByWorkout.get(record.workoutId)
      if (list) list.push(record)
      else existingByWorkout.set(record.workoutId, [record])
    }

    const best = new Map<
      string,
      { candidate: PersonalBestCandidate; workoutId: string; date: Date }
    >()
    const outdatedByWorkout = new Map<string, string[]>()

    for (let i = 0; i < workouts.length; i += 100) {
      const batch = workouts.slice(i, i + 100)
      const streams = await workoutStreamRepository.findSeriesByWorkoutIds(
        batch.map((workout: { id: string }) => workout.id),
        ['time', 'watts', 'distance']
      )
      let lastYieldAt = Date.now()
      for (let idx = 0; idx < batch.length; idx++) {
        const workout = batch[idx]!
        const workoutStreams = streams.get(workout.id)
        if (!workoutStreams) continue

        const candidates = this.collectCandidates({ ...workout, streams: workoutStreams })
        for (const candidate of candidates) {
          const current = best.get(candidate.type)
          if (
            !current ||
            isBetter(candidate, current.candidate.value) ||
            (candidate.value === current.candidate.value && workout.date < current.date)
          ) {
            best.set(candidate.type, { candidate, workoutId: workout.id, date: workout.date })
          }
        }

        const existingForWorkout = existingByWorkout.get(workout.id)
        if (existingForWorkout?.length) {
          const outdated = existingForWorkout
            .filter((record) => {
              const candidate = candidates.find((c) => c.type === record.type)
              if (!candidate)
                return (
                  changedSport(record.type, workout.type) || canSupport(record.type, workoutStreams)
                )
              return candidate.value !== record.value && !isBetter(candidate, record.value)
            })
            .map((record) => record.type)
          if (outdated.length > 0) outdatedByWorkout.set(workout.id, outdated)
        }

        if (idx + 1 < batch.length && ((idx + 1) % 5 === 0 || Date.now() - lastYieldAt >= 20)) {
          await new Promise<void>((resolve) => setImmediate(resolve))
          lastYieldAt = Date.now()
        }
      }
    }

    for (const [workoutId, types] of outdatedByWorkout.entries()) {
      await prisma.personalBest.deleteMany({
        where: { userId, workoutId, type: { in: types } }
      })
    }

    const restoredTypes = new Set([...outdatedByWorkout.values()].flat())
    for (const { candidate, workoutId, date } of best.values()) {
      await this.processCandidate(
        userId,
        workoutId,
        date,
        candidate,
        prisma,
        !restoredTypes.has(candidate.type)
      )
    }

    const completedAt = new Date()
    await prisma.user.update({
      where: { id: userId },
      data: { personalBestsBackfilledAt: completedAt, runningRecordsV1At: completedAt }
    })

    return workouts.length
  },

  /**
   * Find fastest time for standard distances (m)
   */
  findFastestDistanceSegments(times: number[], distances: number[]): PersonalBestCandidate[] {
    const targets = [
      { dist: 400, label: '400m', type: 'RUN_400M' },
      { dist: 1000, label: '1km', type: 'RUN_1K' },
      { dist: 1609, label: '1mi', type: 'RUN_1MI' },
      { dist: 5000, label: '5km', type: 'RUN_5K' },
      { dist: 10000, label: '10km', type: 'RUN_10K' },
      { dist: 21097, label: 'Half Marathon', type: 'RUN_HM' },
      { dist: 42195, label: 'Marathon', type: 'RUN_MARATHON' }
    ]

    const results: PersonalBestCandidate[] = []
    const last = distances.length - 1
    if (last < 1 || distances.length !== times.length) return results
    const span = distances[last]! - distances[0]!

    for (const target of targets) {
      let minTime = Infinity
      if (span < target.dist) {
        // Only a recording that ends short may use the GPS tolerance.
        if (span < target.dist * 0.998) continue
        minTime = ((times[last]! - times[0]!) * target.dist) / span
      } else {
        // Between samples the time is linear, so a fastest segment starts or ends on a sample.
        let start = 0
        for (let end = 1; end <= last; end++) {
          const finish = distances[end]!
          while (start < end && finish - distances[start]! >= target.dist) {
            const extra = finish - distances[start]! - target.dist
            const step = finish - distances[end - 1]!
            if (step > 0 && extra <= step) {
              const duration =
                times[end]! - times[start]! - (extra / step) * (times[end]! - times[end - 1]!)
              if (duration > 0 && duration < minTime) minTime = duration
            }
            start++
          }
          if (start === 0) continue
          const extra = finish - distances[start - 1]! - target.dist
          const step = distances[start]! - distances[start - 1]!
          if (extra > 0 && extra < step) {
            const duration =
              times[end]! - times[start - 1]! - (extra / step) * (times[start]! - times[start - 1]!)
            if (duration > 0 && duration < minTime) minTime = duration
          }
        }
      }

      if (Number.isFinite(minTime) && minTime > 0) {
        results.push({
          type: target.type,
          category: 'RUN',
          // Whole seconds, as they are shown: a fraction is no new record.
          value: Math.round(minTime),
          unit: 's',
          label: `Fastest ${target.label}`
        })
      }
    }

    return results
  },

  /**
   * Check if a candidate beats the current record and save it
   */
  async processCandidate(
    userId: string,
    workoutId: string,
    date: Date,
    candidate: PersonalBestCandidate,
    prismaOverride?: any,
    recordHistory = true
  ): Promise<boolean> {
    const prisma = prismaOverride || globalPrisma
    const check = async (db: any) => {
      const existing = await db.personalBest.findUnique({
        where: { userId_type: { userId, type: candidate.type } }
      })
      return { existing, ...this.compareWithRecord(candidate, workoutId, date, existing) }
    }

    // Most candidates change nothing, so only the others wait for the lock.
    if (!(await check(prisma)).changesRecord) return false

    return await prisma.$transaction(async (tx: any) => {
      // Imports run side by side: without the lock, a slower one could replace a better record.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`personal-bests:${userId}`}))`
      const { existing, isValueImprovement, changesRecord } = await check(tx)
      if (!changesRecord) return false

      await tx.personalBest.upsert({
        where: {
          userId_type: {
            userId,
            type: candidate.type
          }
        },
        update: {
          value: candidate.value,
          workoutId,
          date,
          category: candidate.category,
          unit: candidate.unit,
          metadata: candidate.metadata
        },
        create: {
          userId,
          type: candidate.type,
          category: candidate.category,
          value: candidate.value,
          unit: candidate.unit,
          workoutId,
          date,
          metadata: candidate.metadata
        }
      })

      // Log achievement to MetricHistory. Checking the same workout again is not one, nor is an
      // old workout.
      if (!isValueImprovement || existing?.workoutId === workoutId) return false
      if (!recordHistory || Date.now() - date.getTime() > NEW_WORKOUT_MS) return false
      await tx.metricHistory.create({
        data: {
          userId,
          type: `PB_${candidate.type}`,
          value: candidate.value,
          oldValue: existing?.value || null,
          workoutId,
          source: 'AUTOMATIC',
          date,
          notes: `New Personal Best: ${candidate.label}`
        }
      })

      return true
    })
  },

  compareWithRecord(
    candidate: PersonalBestCandidate,
    workoutId: string,
    date: Date,
    existing: any
  ): { isValueImprovement: boolean; changesRecord: boolean } {
    const isValueImprovement = !existing || isBetter(candidate, existing.value)

    // The same effort in an older workout: the record dates from then, imports run in any order
    const isEarlierTie = !!existing && candidate.value === existing.value && date < existing.date

    // The same effort of the same workout: only its details are filled in
    const isSameWorkoutBackfill =
      !!existing &&
      existing.workoutId === workoutId &&
      candidate.value === existing.value &&
      Boolean(candidate.metadata)

    return {
      isValueImprovement,
      changesRecord: isValueImprovement || isEarlierTie || isSameWorkoutBackfill
    }
  }
}
