import { getServerSession } from '../../../../../utils/session'
import {
  issuesRepository,
  withoutAuthorEmail
} from '../../../../../utils/repositories/issuesRepository'
import { z } from 'zod/v3'

const reactionSchema = z.object({
  emoji: z.string().min(1).max(10)
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const issueId = getRouterParam(event, 'id')
  const commentId = getRouterParam(event, 'commentId')

  if (!issueId || !commentId) {
    throw createError({ statusCode: 400, statusMessage: 'Missing issueId or commentId' })
  }

  const body = await readBody(event)
  const result = reactionSchema.safeParse(body)
  if (!result.success) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid emoji' })
  }

  const isAdmin = Boolean(session.user.isAdmin)
  const issue = await issuesRepository.getById(
    issueId,
    isAdmin ? undefined : session.user.id,
    isAdmin
  )
  if (!issue) {
    throw createError({ statusCode: 404, statusMessage: 'Issue not found' })
  }

  const comment = issue.comments.find((comment) => comment.id === commentId)
  if (!comment) {
    throw createError({ statusCode: 404, statusMessage: 'Comment not found' })
  }

  const updatedComment = await issuesRepository.toggleReaction(
    issueId,
    commentId,
    session.user.id,
    result.data.emoji
  )

  if (!updatedComment) {
    throw createError({ statusCode: 404, statusMessage: 'Comment not found' })
  }

  return isAdmin ? updatedComment : withoutAuthorEmail(updatedComment)
})
