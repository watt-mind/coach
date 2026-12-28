import { beforeEach, describe, expect, it, vi } from 'vitest'
import { saveWorkoutAnalysis } from '../../../../server/utils/workout-analysis-result'

/** The stored row, with the conditional write of the repository. */
const db = vi.hoisted(() => ({ row: {} as any }))

vi.mock('../../../../server/utils/db', () => ({
  prisma: { workout: { findUnique: async () => ({ ...db.row }) } }
}))
vi.mock('../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    updateAnalysis: async (_id: string, statuses: string[], data: any, where: any = {}) => {
      const matches = Object.entries(where).every(([key, value]: [string, any]) =>
        value?.is
          ? db.row[key]?.updatedAt === value.is.updatedAt
          : value?.gt
            ? db.row[key] > value.gt
            : value?.gte
              ? db.row[key] >= value.gte && db.row[key] <= value.lte
              : db.row[key] === value
      )
      if (!statuses.includes(db.row.aiAnalysisStatus) || !matches) return null
      return Object.assign(db.row, data)
    }
  }
}))

const readAt = new Date('2026-03-01T10:00:00Z')
const answer = { aiAnalysis: 'Good ride', overallScore: 8 }

describe('saving the answer of an analysis', () => {
  let read: any

  beforeEach(() => {
    db.row = {
      id: 'w1',
      plannedWorkoutId: 'p1',
      notes: 'Tired legs',
      type: 'Ride',
      date: new Date('2026-03-01T08:00:00Z'),
      durationSec: 3600,
      averageWatts: 150,
      normalizedPower: null,
      tss: 60,
      trainingLoad: null,
      aiAnalysisStatus: 'PROCESSING',
      aiAnalyzedAt: null
    }
    read = { ...db.row }
  })

  it('is current when the workout is as the run read it', async () => {
    await expect(saveWorkoutAnalysis(read, readAt, answer)).resolves.toBe('COMPLETED')
    expect(db.row).toMatchObject({ ...answer, aiAnalysisStatus: 'COMPLETED' })
  })

  it.each([
    ['the plan', { plannedWorkoutId: null }],
    ['a note it read', { notes: 'Fresh legs' }],
    ['the sport', { type: 'Run' }],
    ['the duration', { durationSec: 1800 }],
    ['the power', { averageWatts: 250 }],
    ['the load', { tss: 95 }],
    ['a value that was missing', { normalizedPower: 160 }]
  ])('is outdated, without scores, when %s changed', async (_name, change) => {
    Object.assign(db.row, change)

    await expect(saveWorkoutAnalysis(read, readAt, answer)).resolves.toBe('OUTDATED')
    expect(db.row).toMatchObject({
      aiAnalysis: 'Good ride',
      overallScore: null,
      aiAnalysisStatus: 'OUTDATED'
    })
  })

  it('stays current when a first note is written meanwhile', async () => {
    read.notes = null

    await expect(saveWorkoutAnalysis(read, readAt, answer)).resolves.toBe('COMPLETED')
  })

  it.each([
    ['a first plan is linked', { plannedWorkoutId: null }, {}],
    ['only the spacing of the note changes', {}, { notes: 'Tired  legs\n' }],
    ['a sync corrects the time by seconds', {}, { durationSec: 3604 }],
    ['a sync rounds the power differently', {}, { averageWatts: 151 }],
    ['a sync empties the load until it is worked out again', {}, { tss: null }]
  ])('stays current when %s meanwhile', async (_name, before, change) => {
    Object.assign(read, before)
    Object.assign(db.row, change)

    await expect(saveWorkoutAnalysis(read, readAt, answer)).resolves.toBe('COMPLETED')
  })

  it.each([
    ['no load', { tss: null }],
    ['only our estimate', { tss: 40, tssEstimate: 40 }]
  ])('keeps an automatic answer when the streams replace %s', async (_name, load) => {
    Object.assign(read, load)
    Object.assign(db.row, { tss: 65, aiAnalysis: null, isDuplicate: false })

    await expect(saveWorkoutAnalysis(read, readAt, answer, 'AUTOMATIC')).resolves.toBe('COMPLETED')
  })

  it('is outdated when the provider sends a load in place of our estimate', async () => {
    Object.assign(read, { tss: 40, tssEstimate: 40 })
    Object.assign(db.row, { tss: null, trainingLoad: 95 })

    await expect(saveWorkoutAnalysis(read, readAt, answer)).resolves.toBe('OUTDATED')
  })

  it('leaves a changed workout without analysis to the next automatic one', async () => {
    Object.assign(db.row, { type: 'Run', aiAnalysis: null, isDuplicate: false })

    await expect(saveWorkoutAnalysis(read, readAt, answer, 'AUTOMATIC')).resolves.toBe('OUTDATED')
    expect(db.row).toMatchObject({ aiAnalysis: null, aiAnalysisStatus: 'OUTDATED' })
  })

  it.each([
    ['a rating', { rpe: 8 }],
    ['the planned session', { plannedWorkout: { id: 'p1', type: 'Ride', durationSec: 5400 } }]
  ])('keeps an automatic answer as outdated when only %s changed', async (_name, change) => {
    const plan: any = { id: 'p1', type: 'Ride', durationSec: 3600 }
    Object.assign(read, { rpe: 4 })
    Object.assign(db.row, { rpe: 4, plannedWorkout: plan, aiAnalysis: null, isDuplicate: false })
    Object.assign(db.row, change)

    // Without the answer, the next sync would pay for a second one
    await expect(saveWorkoutAnalysis(read, readAt, answer, 'AUTOMATIC', plan)).resolves.toBe(
      'OUTDATED'
    )
    expect(db.row).toMatchObject({ aiAnalysis: 'Good ride', overallScore: null })
  })

  it('stays current when a first rating arrives and the plan is as it was read', async () => {
    const plan: any = { id: 'p1', type: 'Ride', durationSec: 3600, title: 'Easy' }
    Object.assign(read, { rpe: null, feel: null })
    Object.assign(db.row, { rpe: 8, feel: 2, plannedWorkout: { ...plan, title: 'Endurance' } })

    await expect(saveWorkoutAnalysis(read, readAt, answer, 'MANUAL', plan)).resolves.toBe(
      'COMPLETED'
    )
  })

  it('replaces the outdated answer that an older run saved meanwhile', async () => {
    Object.assign(db.row, {
      aiAnalysisStatus: 'OUTDATED',
      aiAnalyzedAt: new Date(readAt.getTime() + 1000)
    })

    await expect(saveWorkoutAnalysis(read, readAt, answer)).resolves.toBe('COMPLETED')
  })

  it('leaves the workout to a newer run', async () => {
    db.row.aiAnalysisStatus = 'PENDING'

    await expect(saveWorkoutAnalysis(read, readAt, answer)).resolves.toBeNull()
    expect(db.row).not.toHaveProperty('aiAnalysis')
  })
})
