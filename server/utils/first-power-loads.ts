import type { Prisma } from '@prisma/client'
import { findSportProfile, thresholdProfile } from '../../shared/sport-family'
import { scheduleStressRecalculation } from './calculate-workout-stress'
import { prisma } from './db'
import { hasPowerLoad, normalizeTSS } from './normalize-tss'
import { dispatchTask } from './task-dispatcher'
import { isEstimatedTSS, isLoadPending } from './workout-edits'
import { findEnteredFtp, usesGeneralFtp } from './workout-ftp'

const BATCH_SIZE = 200

export interface FirstPowerLoadsPayload {
  userId: string
  types: (string | null)[]
  /** The last workout of the batch before. */
  after?: { date: string; id: string }
}

const withEstimate = (userId: string) =>
  ({ userId, isDuplicate: false, tssEstimate: { not: null } }) satisfies Prisma.WorkoutWhereInput

/** Whether a sport had no usable threshold power in the profiles from before, and now has one. */
async function gainedFirstFtp(userId: string, type: string | null, before: any[], after: any[]) {
  const read = (profiles: any[]) => ({
    owner: thresholdProfile(findSportProfile<any>(profiles, type), 'ftp'),
    general: profiles.find((profile) => profile.isDefault)
  })
  const [old, now] = [read(before), read(after)]
  if (usesGeneralFtp(type)) {
    const ftpOf = ({ owner, general }: typeof old) => owner?.ftp || general?.ftp
    return !ftpOf(old) && Boolean(ftpOf(now))
  }
  // A value taken over from cycling can start to look like an own one when the general FTP changes.
  const previous = before.find(({ id }) => id === now.owner?.id)
  if (!now.owner?.ftp || previous?.ftp === now.owner.ftp) return false
  const usable = ({ owner, general }: typeof old) =>
    findEnteredFtp(userId, owner, async () => general)
  return !(await usable(old)) && Boolean(await usable(now))
}

/**
 * The first threshold power of a sport lets a job work out the loads that could only be estimated
 * until then. A later change leaves the loads of earlier workouts alone.
 */
export async function scheduleFirstPowerLoads(userId: string, before: any[], after: any[]) {
  // The change is saved by now, so a failure here must not fail it.
  try {
    const hasNewFtp = after.some(
      ({ id, ftp }) => ftp && ftp !== before.find((profile) => profile.id === id)?.ftp
    )
    if (!hasNewFtp) return
    const estimated = await prisma.workout.groupBy({
      by: ['type'],
      where: withEstimate(userId)
    })
    const types: FirstPowerLoadsPayload['types'] = []
    for (const { type } of estimated) {
      if (await gainedFirstFtp(userId, type, before, after)) types.push(type)
    }
    if (types.length > 0) await requestLoads({ userId, types })
  } catch (error) {
    console.error('Failed to schedule the loads for the first threshold power:', error)
  }
}

async function requestLoads(payload: FirstPowerLoadsPayload) {
  await dispatchTask('calculate-first-power-loads', payload, {
    concurrencyKey: payload.userId,
    tags: [`user:${payload.userId}`]
  })
}

/** Replaces estimated loads by those from the recorded power, one batch per job. */
export async function calculateFirstPowerLoads({ userId, types, after }: FirstPowerLoadsPayload) {
  const workouts = await prisma.workout.findMany({
    where: {
      ...withEstimate(userId),
      AND: [
        { OR: types.map((type) => ({ type })) },
        ...(after
          ? [{ OR: [{ date: { gt: after.date } }, { date: after.date, id: { gt: after.id } }] }]
          : [])
      ]
    },
    orderBy: [{ date: 'asc' }, { id: 'asc' }],
    take: BATCH_SIZE
  })

  let firstDate: Date | undefined
  let changedCount = 0
  for (const workout of workouts) {
    if (!isEstimatedTSS(workout) || isLoadPending(workout)) continue
    try {
      if (!(await hasPowerLoad(workout))) continue
      await normalizeTSS(workout.id, userId)
    } catch (error) {
      console.error(`Failed to calculate the load of workout ${workout.id}:`, error)
      continue
    }
    changedCount++
    if (!firstDate) {
      firstDate = workout.date
      // Already now, because a repeated job no longer finds this workout.
      await scheduleStressRecalculation(userId, firstDate)
    }
  }
  if (changedCount > 1) await scheduleStressRecalculation(userId, firstDate!)

  const last = workouts.at(-1)
  if (last && workouts.length === BATCH_SIZE) {
    await requestLoads({ userId, types, after: { date: last.date.toISOString(), id: last.id } })
  }
  return { changedCount }
}
