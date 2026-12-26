import { createError } from 'h3'

export interface TemplateContent {
  blocks: Array<{ weeks?: Array<{ workouts?: unknown[] }> }>
}

/** Refuses a template without a single entry: applying it would only clear the calendar. */
export function assertTemplateHasWorkouts(template: TemplateContent) {
  const isFilled = template.blocks.some((block) =>
    block.weeks?.some((week) => (week.workouts?.length ?? 0) > 0)
  )
  if (!isFilled) {
    throw createError({
      statusCode: 422,
      message: 'This plan has no workouts yet. Add some before you use it.'
    })
  }
}
