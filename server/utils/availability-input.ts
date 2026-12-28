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
      slots: z.array(z.any()).nullish(),
      notes: z.string().nullish(),
      /** Shown as a rest day because nothing is stored for it. Never replaces a stored day. */
      isNew: z.boolean().optional()
    })
  )
  .refine((days) => new Set(days.map((day) => day.dayOfWeek)).size === days.length, {
    message: 'each day of the week can appear only once'
  })

/**
 * The days of a request body, or an error that names what is wrong with them. `stored` is the saved
 * schedule, for clients that send back days they did not edit: a session saved before sessions
 * needed a time and a duration does not make their request fail.
 */
export function parseAvailability(body: any, stored: { dayOfWeek: number; slots?: any }[] = []) {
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
  for (const [index, { dayOfWeek, slots }] of result.data.entries()) {
    const before = stored.find((day) => day.dayOfWeek === dayOfWeek)?.slots
    const isStored = (slot: any) =>
      Array.isArray(before) &&
      before.some((old) => old?.startTime === slot?.startTime && old?.duration === slot?.duration)
    const invalid = slots?.findIndex((slot) => !isUsableSlot(slot) && !isStored(slot)) ?? -1
    if (invalid >= 0) {
      throw createError({
        statusCode: 400,
        message: `Invalid availability: ${index}.slots.${invalid}: each session needs a start time and a duration above 0`
      })
    }
  }
  return result.data
}
