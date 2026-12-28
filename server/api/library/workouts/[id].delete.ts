import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import {
  getLibraryAccessContext,
  getReadableLibraryOwnerIds,
  parseLibraryScope
} from '../../../utils/library-access'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const id = getRouterParam(event, 'id')
  const context = getLibraryAccessContext(session.user)
  const scope = parseLibraryScope(getQuery(event).scope, context.isCoaching ? 'all' : 'athlete')

  if (!id) throw createError({ statusCode: 404, message: 'Template not found' })
  const { count } = await prisma.workoutTemplate.deleteMany({
    where: { id, userId: { in: getReadableLibraryOwnerIds(context, scope) } }
  })
  if (!count) throw createError({ statusCode: 404, message: 'Template not found' })

  return { success: true }
})
