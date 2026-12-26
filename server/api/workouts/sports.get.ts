import { selectableSports } from '../../../shared/sport-family'
import { defineEventHandler, createError } from 'h3'
import { prisma } from '../../utils/db'
import { getEffectiveUserId } from '../../utils/coaching'
import { requireAuth } from '../../utils/auth-guard'

export default defineEventHandler(async (event) => {
  await requireAuth(event, ['workout:read'])
  const userId = await getEffectiveUserId(event)

  if (!userId) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Unauthorized'
    })
  }

  // Every sport ever recorded, so that an abandoned one can still be analyzed
  const sports = await prisma.workout.groupBy({
    by: ['type'],
    where: {
      userId,
      isDuplicate: false,
      type: { not: null }
    },
    _max: { date: true },
    orderBy: { _max: { date: 'desc' } }
  })

  return selectableSports(sports.map((s) => s.type!))
})
