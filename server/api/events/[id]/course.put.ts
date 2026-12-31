import { z } from 'zod/v3'
import { requireAuth } from '../../../utils/auth-guard'
import { prisma } from '../../../utils/db'
import {
  MAX_COURSE_M,
  MAX_COURSE_STEPS,
  MAX_HEIGHT_M,
  MIN_COURSE_M,
  MIN_COURSE_STEPS,
  MIN_HEIGHT_M
} from '../../../../shared/race-course'

defineRouteMeta({
  openAPI: {
    tags: ['Events'],
    summary: 'Save the course of an event',
    description:
      'Stores the height profile of the race course, which the race plan uses for targets by section. Replaces the one stored before (session or Bearer with goal:write).',
    inputSchema: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['distanceM', 'elevations'],
            properties: {
              name: { type: 'string', nullable: true, description: 'Name of the file' },
              distanceM: { type: 'number', description: 'Length of the course in meters' },
              elevations: {
                type: 'array',
                items: { type: 'number' },
                description:
                  'Heights in meters at even distances, from the start to the finish (11 to 2001)'
              }
            }
          }
        }
      }
    }
  }
})

const courseSchema = z.object({
  name: z.string().trim().max(200).nullish(),
  distanceM: z.number().min(MIN_COURSE_M).max(MAX_COURSE_M),
  elevations: z
    .array(z.number().min(MIN_HEIGHT_M).max(MAX_HEIGHT_M))
    .min(MIN_COURSE_STEPS + 1)
    .max(MAX_COURSE_STEPS + 1)
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['goal:write'])

  const result = courseSchema.safeParse(await readBody(event))
  if (!result.success) {
    throw createError({ statusCode: 400, message: 'Invalid input', data: result.error.issues })
  }

  const race = await prisma.event.findFirst({
    where: { id: getRouterParam(event, 'id'), userId: user.id },
    select: { id: true }
  })
  if (!race) throw createError({ statusCode: 404, message: 'Event not found' })

  const course = {
    name: result.data.name || null,
    distanceM: Math.round(result.data.distanceM),
    elevations: result.data.elevations
  }
  await prisma.eventCourse.upsert({
    where: { eventId: race.id },
    create: { eventId: race.id, ...course },
    update: course
  })
  return { success: true }
})
