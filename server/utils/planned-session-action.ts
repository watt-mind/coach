import { createError } from 'h3'
import { isPlannedNote } from '../../shared/planned-note'

export function assertSessionAction(
  session: {
    type?: string | null
    category?: string | null
    date: Date
    completed?: boolean | null
  },
  sourceDate?: unknown,
  skipping = false
) {
  if (isPlannedNote(session))
    throw createError({
      statusCode: 409,
      message: 'A calendar note cannot be completed or skipped.'
    })

  if (
    sourceDate !== undefined &&
    (sourceDate !== session.date.toISOString().slice(0, 10) || (skipping && session.completed))
  ) {
    throw createError({
      statusCode: 409,
      message: 'This session has changed. Check the current schedule and try again.'
    })
  }
}
