import type { H3Event } from 'h3'
import { z } from 'zod/v3'

const schema = z.object({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500).optional()
})

/** The new name and description of a team or an athlete group, with the limits of creating one. */
export async function readNameAndDescription(event: H3Event) {
  const result = schema.safeParse(await readBody(event))
  if (!result.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid input',
      data: result.error.issues
    })
  }
  return result.data
}
