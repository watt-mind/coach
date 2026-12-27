import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { prisma } from '../../server/utils/db'
import { workoutRepository } from '../../server/utils/repositories/workoutRepository'
import { lockUser } from '../../server/utils/user-lock'
import { lockImportedWorkout } from '../../trigger/utils/lock-imported-workout'

const userId = 'imported-lock-user'
const id = 'imported-lock-workout'
const clear = () => prisma.user.deleteMany({ where: { id: userId } })
const read = () => prisma.workout.findUniqueOrThrow({ where: { id } })

describe('an import next to an edit of the athlete', () => {
  beforeAll(clear)
  beforeEach(async () => {
    await clear()
    await prisma.user.create({ data: { id: userId, email: 'imported-lock@example.test' } })
    await prisma.workout.create({
      data: {
        id,
        userId,
        source: 'hevy',
        externalId: 'x',
        type: 'WeightTraining',
        title: 'Imported',
        date: new Date('2026-11-20T08:00:00Z'),
        durationSec: 3600,
        notes: 'X'
      }
    })
  })
  afterAll(clear)

  it('keeps an edit without a transaction waiting until the import has committed', async () => {
    let isSaved = false
    let edit: Promise<unknown> | undefined
    await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      expect(await lockImportedWorkout(tx, userId, 'hevy', 'x')).toMatchObject({ id })
      edit = prisma.workout
        .update({ where: { id }, data: { title: 'Rehab session' } })
        .then(() => (isSaved = true))
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(isSaved).toBe(false)
      await tx.workout.update({ where: { id }, data: { title: 'Imported' } })
    })
    await edit
    expect((await read()).title).toBe('Rehab session')
  })

  it('saves a note only while neither its text nor its time changed', async () => {
    const { notesUpdatedAt } = await read()
    const save = (time: Date | null) =>
      workoutRepository.update(id, { notes: 'Y' }, { notes: 'X', notesUpdatedAt: time })
    await prisma.workout.update({ where: { id }, data: { notesUpdatedAt: new Date() } })
    await expect(save(notesUpdatedAt)).rejects.toMatchObject({ code: 'P2025' })
    await expect(save((await read()).notesUpdatedAt)).resolves.toMatchObject({ notes: 'Y' })
  })
})
