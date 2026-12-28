import { saveInLibraryFolder } from '../../../utils/library-folder'
import { getServerSession } from '../../../utils/session'
import { z } from 'zod/v3'
import {
  getLibraryAccessContext,
  getWritableLibraryOwnerId,
  parseLibraryScope
} from '../../../utils/library-access'

const bulkMoveSchema = z.object({
  templateIds: z.array(z.string()).min(1),
  folderId: z.string().nullable(),
  ownerScope: z.enum(['athlete', 'coach']).optional()
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const validation = bulkMoveSchema.safeParse(await readBody(event))
  if (!validation.success) {
    throw createError({ statusCode: 400, message: validation.error.message })
  }

  const context = getLibraryAccessContext(session.user)
  const { templateIds, folderId, ownerScope } = validation.data
  const ownerUserId = getWritableLibraryOwnerId(context, parseLibraryScope(ownerScope, 'coach'))

  await saveInLibraryFolder('workout', ownerUserId, folderId, (tx) =>
    tx.workoutTemplate.updateMany({
      where: { userId: ownerUserId, id: { in: templateIds } },
      data: { folderId }
    })
  )

  return { success: true }
})
