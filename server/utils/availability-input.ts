import { createError } from 'h3'
import { z } from 'zod'
import { isUsableSlot } from '../../shared/availability-slots'

const flag = z.boolean().nullish()

const availabilitySchema = z
  .array(
    z.object({
      dayOfWeek: z.number().int().min(0).max(6),
      morning: flag,
      afternoon: flag,
      evening: flag,
      preferredTypes: z.any().optional(),
      indoorOnly: flag,
      outdoorOnly: flag,
      gymAccess: flag,
      bikeAccess: flag,
      slots: z
        .array(
          z.any().refine(isUsableSlot, {
            message: 'each session needs a start time and a duration above 0'
          })
        )
        .nullish(),
      notes: z.string().nullish()
    })
  )
  .refine((days) => new Set(days.map((day) => day.dayOfWeek)).size === days.length, {
    message: 'each day of the week can appear only once'
  })

/** The days of a request body, or an error that names what is wrong with them. */
export function parseAvailability(body: any) {
  if (!Array.isArray(body?.availability)) {
    throw createError({
      statusCode: 400,
      message: 'Invalid request: availability must be an array'
    })
  }

  const result = availabilitySchema.safeParse(body.availability)
  if (!result.success) {
    const issue = result.error.issues[0]
    const field = issue?.path.length ? `${issue.path.join('.')}: ` : ''
    throw createError({
      statusCode: 400,
      message: `Invalid availability: ${field}${issue?.message}`
    })
  }
  return result.data
}
