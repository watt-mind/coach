import { requireAuth } from '../../utils/auth-guard'
import { dailyCheckinRepository } from '../../utils/repositories/dailyCheckinRepository'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['health:write'])

  const body = await readBody(event)
  const { checkinId, answers, userNotes } = body
  // answers: Record<string, "YES" | "NO">

  if (!checkinId || !answers) {
    throw createError({ statusCode: 400, message: 'Missing checkinId or answers' })
  }

  for (let attempt = 1; ; attempt++) {
    const checkin = await dailyCheckinRepository.findById(checkinId)

    if (!checkin) {
      throw createError({ statusCode: 404, message: 'Check-in not found' })
    }

    if (checkin.userId !== user.id) {
      throw createError({ statusCode: 403, message: 'Forbidden' })
    }

    // Update the JSON questions with answers
    const questions = checkin.questions as any[]
    const updatedQuestions = questions.map((q) => {
      if (answers[q.id] && answers[q.id] !== q.answer) {
        return { ...q, answer: answers[q.id] }
      }
      return q
    })

    try {
      return await dailyCheckinRepository.update(
        checkinId,
        {
          // A changed answer also ends regeneration so retries cannot reclaim this row.
          ...(updatedQuestions.some((q, i) => q !== questions[i]) ? { status: 'COMPLETED' } : {}),
          questions: updatedQuestions,
          // An omitted note is left alone, an empty one clears the saved note
          userNotes: userNotes === undefined ? undefined : userNotes || null
        },
        checkin.questions
      )
    } catch (error) {
      if (attempt >= 5 || (error as { code?: string }).code !== 'P2025') throw error
    }
  }
})
