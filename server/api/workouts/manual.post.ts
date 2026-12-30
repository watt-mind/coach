import { z } from 'zod'
import type { Workout } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
import { noteText } from '../../../shared/analysis-status'
import { getSessionRpe } from '../../../shared/training-load'
import { calculateWorkoutStress } from '../../utils/calculate-workout-stress'
import { getUserTimezone, parseWorkoutInstant } from '../../utils/date'
import { assertNotOnFutureDay } from '../../utils/planned-workout-completion'
import { assertLoggedOnPlanDay, getKnownTimezone } from '../../utils/planned-workout-linking'
import { hasEditedTss } from '../../utils/workout-edits'
import { isFutureWorkoutDay, workoutValueError } from '../../utils/workout-values'
import { editWorkout } from '../../utils/services/workoutEditService'
import {
  followCorrectionOnShownActivity,
  readSettledEntry,
  relinkCorrectedWorkout
} from '../../utils/workout-relink'
import { metabolicService } from '../../utils/services/metabolicService'
import { isNutritionTrackingEnabled } from '../../utils/nutrition/feature'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Create manual workout',
    description: 'Creates a manual workout entry for the user.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['title', 'date', 'durationSec'],
            properties: {
              clientId: { type: 'string', format: 'uuid' },
              title: { type: 'string' },
              description: { type: 'string' },
              notes: { type: 'string', description: "The athlete's own notes on the workout" },
              type: { type: 'string' },
              date: {
                type: 'string',
                description: 'ISO date-time, or YYYY-MM-DD for a day in the user timezone'
              },
              durationSec: { type: 'integer' },
              distanceMeters: { type: 'number' },
              tss: { type: 'number' },
              rpe: { type: 'integer' },
              plannedWorkoutId: {
                type: 'string',
                nullable: true,
                description:
                  'The planned workout that this entry completes. In a correction, another one replaces the link, null removes it, and leaving it out keeps it.'
              },
              entryId: {
                type: 'string',
                description:
                  'Chosen by the client for one entry. Sending the entry again with the same id returns the saved workout.'
              },
              isCorrection: {
                type: 'boolean',
                description:
                  'The entry was sent before with other values. A workout saved with the same id gets the new ones.'
              }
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
      404: { description: 'Planned workout not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['workout:write'])

  const userId = user.id
  const body = (await readBody(event)) ?? {}

  const id = z.string().uuid().optional().safeParse(body.clientId)
  if (!id.success) throw createError({ statusCode: 400, message: 'clientId must be a UUID' })
  const { entryId } = body
  if (entryId && !(typeof entryId === 'string' && /^[\w-]{1,64}$/.test(entryId))) {
    throw createError({ statusCode: 400, message: 'Invalid entry ID' })
  }
  // The web form sends `entryId`, the mobile app `clientId`.
  const externalId = id.data
    ? 'manual-client-' + id.data.toLowerCase()
    : entryId
      ? `manual-${entryId}`
      : undefined
  const replay = () =>
    externalId
      ? prisma.workout.findUnique({
          where: { userId_source_externalId: { userId, source: 'manual', externalId } }
        })
      : null
  const existing = await replay()
  const isCorrection = body.isCorrection === true
  if (existing && !isCorrection) return { success: true, workout: existing }
  // Validate required fields
  if (!body.title || !body.date || !body.durationSec) {
    throw createError({
      statusCode: 400,
      message: 'Title, date, and duration are required'
    })
  }

  // An entered 0 is a load of 0, not a missing one.
  const enteredNumber = (value: unknown) =>
    value === undefined || value === null || value === '' ? null : Number(value)
  // Without `||`, which would also hide what is not a number.
  const nonZero = (value: number | null) => (value === 0 ? null : value)
  const durationSec = Math.trunc(Number(body.durationSec))
  const distanceMeters = nonZero(enteredNumber(body.distanceMeters))
  const tss = enteredNumber(body.tss)
  const rpe = nonZero(enteredNumber(body.rpe))
  const valueError = workoutValueError({
    type: body.type,
    durationSec,
    distanceMeters,
    tss,
    rpe
  })
  if (valueError) throw createError({ statusCode: 400, message: valueError })

  const timezone = await getUserTimezone(userId)
  const date = parseWorkoutInstant(String(body.date), timezone)
  if (Number.isNaN(date.getTime())) {
    throw createError({ statusCode: 400, message: 'Invalid date' })
  }
  if (isFutureWorkoutDay(date, timezone)) {
    throw createError({ statusCode: 400, message: 'A workout cannot be logged for a future day.' })
  }

  const knownTimezone = body.plannedWorkoutId ? await getKnownTimezone(userId, timezone) : null
  const checkPlan = (plan: { date: Date }) =>
    assertLoggedOnPlanDay({ date, entered: String(body.date) }, plan, knownTimezone)

  // Authorize the optional link before creating anything. The centralized session
  // resolves coach "act as" requests to the athlete, so userId is the effective owner.
  if (body.plannedWorkoutId) {
    const plannedWorkout = await prisma.plannedWorkout.findFirst({
      where: {
        id: body.plannedWorkoutId,
        userId
      },
      select: { id: true, date: true }
    })

    if (!plannedWorkout) {
      throw createError({
        statusCode: 404,
        message: 'Planned workout not found'
      })
    }
    assertNotOnFutureDay(plannedWorkout, timezone)
    checkPlan(plannedWorkout)
  }

  // The link of the activity that shows a merged entry, for the answer
  let shownPlan: { plannedWorkoutId: string | null } | undefined
  const correct = async (saved: Workout) => {
    const storedRpe = rpe && Math.trunc(rpe)
    const notes = body.notes || null
    const corrected = await editWorkout(
      userId,
      saved,
      {
        title: body.title,
        type: body.type || 'Activity',
        date,
        description: body.description,
        durationSec,
        distanceMeters,
        // Without an entered load, one that we estimated stays.
        ...((tss !== null || hasEditedTss(saved)) && { tss })
      },
      {
        ...(storedRpe !== saved.rpe && {
          rpe: storedRpe,
          sessionRpe: getSessionRpe(storedRpe, durationSec)
        }),
        ...(notes !== saved.notes && {
          notes,
          ...(noteText(notes) !== noteText(saved.notes) && { notesUpdatedAt: new Date() })
        })
      },
      undefined,
      { isLoadEntered: tss !== null }
    )
    if (corrected.isDuplicate) await followCorrectionOnShownActivity(userId, corrected)
    const planId = body.plannedWorkoutId === undefined ? undefined : body.plannedWorkoutId || null
    // A merged entry is hidden: its own link says nothing about the activity that shows it
    if (
      planId !== undefined &&
      (corrected.isDuplicate || planId !== (corrected.plannedWorkoutId ?? null))
    ) {
      await relinkCorrectedWorkout(userId, saved.id, planId, checkPlan)
      shownPlan = { plannedWorkoutId: planId }
    }
    return corrected
  }

  try {
    // Create a manual workout entry
    const data = {
      userId,
      // Unique ID for manual entries
      externalId: externalId ?? `manual-${randomUUID()}`,
      source: 'manual',
      title: body.title,
      description: body.description || null,
      ...(body.notes ? { notes: body.notes, notesUpdatedAt: new Date() } : {}),
      type: body.type || 'Activity',
      date,
      durationSec,
      distanceMeters,
      tss,
      rpe: rpe && Math.trunc(rpe),
      sessionRpe: getSessionRpe(rpe && Math.trunc(rpe), durationSec),
      plannedWorkoutId: body.plannedWorkoutId || null
    }
    const create = () => workoutRepository.create(data, { completePlanned: true, checkPlan })
    const workout = existing
      ? await correct(existing)
      : await create().catch(async (error: any) => {
          const winner = error?.code === 'P2002' && isCorrection ? await replay() : null
          if (!winner) throw error
          return correct(winner)
        })

    // Calculate CTL/ATL for the new workout
    try {
      const { ctl, atl } = await calculateWorkoutStress(workout.id, userId)
      workout.ctl = ctl
      workout.atl = atl
    } catch (error) {
      console.error('Error calculating workout stress metrics:', error)
      // Don't fail the request if stress calculation fails
    }

    // The calculation can have stored an estimated load, and a correction another plan.
    try {
      Object.assign(workout, await readSettledEntry(workout.id), shownPlan)
    } catch (error) {
      console.error('Error reading the calculated load:', error)
    }

    // REACTIVE: New completed/manual workouts must refresh same-day fueling targets.
    try {
      if (await isNutritionTrackingEnabled(userId)) {
        await metabolicService.refreshFuelingPlanForWorkout(userId, workout.date)
      }
    } catch (err) {
      console.error('[ManualWorkoutCreate] Failed to trigger regeneration:', err)
    }

    return {
      success: true,
      workout
    }
  } catch (error: any) {
    if (error?.code === 'P2002' && externalId) {
      const winner = await replay()
      if (winner) return { success: true, workout: winner }
    }
    if (error?.statusCode) throw error
    console.error('Error creating manual workout:', error)
    throw createError({
      statusCode: 500,
      message: error.message || 'Failed to create manual workout'
    })
  }
})
