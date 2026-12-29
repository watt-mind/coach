import { z } from 'zod'
import { getServerSession } from '../../../utils/session'
import { noteText, replacesAnalyzedNote } from '../../../../shared/analysis-status'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Update workout notes',
    description: 'Updates the notes for a specific workout.',
    inputSchema: [
      {
        name: 'id',
        in: 'path',
        required: true,
        schema: { type: 'string' }
      }
    ],
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            properties: {
              notes: { type: 'string', nullable: true }
            }
          }
        }
      }
    },
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                workout: { $ref: '#/components/schemas/Workout' }
              }
            }
          }
        }
      },
      400: { description: 'Invalid input' },
      401: { description: 'Unauthorized' },
      404: { description: 'Workout not found' }
    }
  }
})

const MAX_SAVE_ATTEMPTS = 3

export default defineEventHandler(async (event) => {
  const receivedAt = new Date()
  const session = await getServerSession(event)

  if (!session?.user) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }

  const workoutId = getRouterParam(event, 'id')
  if (!workoutId) {
    throw createError({
      statusCode: 400,
      message: 'Workout ID is required'
    })
  }

  const body = (await readBody(event)) ?? {}
  const { notes } = body

  if (typeof notes !== 'string' && notes !== null) {
    throw createError({
      statusCode: 400,
      message: 'Notes must be a string or null'
    })
  }

  // Verify the workout belongs to the user
  const readWorkout = async () => {
    const found = await workoutRepository.getById(workoutId, (session.user as any).id)
    if (!found) {
      throw createError({
        statusCode: 404,
        message: 'Workout not found'
      })
    }
    return found
  }
  let workout = await readWorkout()

  // Update the workout notes
  // Note: Repository update doesn't support 'select' yet, so we use full return or add support
  // Let's assume full object return is fine or we should modify the repo.
  // The client likely expects just the updated fields or the full object.
  // Given the API contract returns { workout: updatedWorkout }, full object is safe.
  // Saving the same note again must not date it after the analysis that has read it.
  // A note has the date of its request, so that the later request wins, whichever is saved first.
  const save = async () => {
    for (let attempt = 1; ; attempt++) {
      if (workout.notesUpdatedAt && new Date(workout.notesUpdatedAt) > receivedAt) return null
      const isSameNote = noteText(workout.notes) === noteText(notes)
      try {
        return await workoutRepository.update(
          workoutId,
          { notes, ...(isSameNote ? {} : { notesUpdatedAt: receivedAt }) },
          // The time too: the same text can have been restored by a newer request.
          { notes: workout.notes, notesUpdatedAt: workout.notesUpdatedAt }
        )
      } catch (error: any) {
        if (error?.code !== 'P2025') throw error
        workout = await readWorkout()
        // The note was saved already, and a newer one has replaced it since.
        if (isSameNote) return null
        if (attempt === MAX_SAVE_ATTEMPTS) throw error
      }
    }
  }
  const updatedWorkout = await save()
  if (!updatedWorkout) return { success: true, workout }

  // An analysis can have finished since the workout was read
  const aiAnalyzedAt = updatedWorkout.aiAnalyzedAt ?? workout.aiAnalyzedAt
  if (replacesAnalyzedNote({ ...workout, aiAnalyzedAt }, notes)) {
    try {
      if (await workoutRepository.markAnalysisOutdated(workoutId, ['COMPLETED'])) {
        updatedWorkout.aiAnalysisStatus = 'OUTDATED'
      }
    } catch (err) {
      console.error('[WorkoutNotes] Failed to mark the analysis outdated:', err)
    }
  }

  return {
    success: true,
    workout: updatedWorkout
  }
})
