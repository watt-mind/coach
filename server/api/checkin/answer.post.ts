import { requireAuth } from '../../utils/auth-guard'
import { dailyCheckinRepository } from '../../utils/repositories/dailyCheckinRepository'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['health:write'])

  const body = (await readBody(event)) ?? {}
  const { checkinId, answers, userNotes } = body
  // answers: Record<string, "YES" | "NO">

  if (!checkinId || !answers) {
    throw createError({ statusCode: 400, message: 'Missing checkinId or answers' })
  }

  // Older clients omit the text. Their first read still protects retries from reused ids.
  let expectedTexts: Record<string, string> | undefined = body.questionTexts
  for (let attempt = 1; ; attempt++) {
    const checkin = await dailyCheckinRepository.findById(checkinId)

    if (!checkin) {
      throw createError({ statusCode: 404, message: 'Check-in not found' })
    }

    if (checkin.userId !== user.id) {
      throw createError({ statusCode: 403, message: 'Forbidden' })
    }

    // Update the JSON questions with answers
    const questions = checkin.questions as { id: string; text: string; answer?: string | null }[]
    const expected: Record<string, string> =
      expectedTexts ?? Object.fromEntries(questions.map((q) => [q.id, q.text] as const))
    expectedTexts = expected
    if (
      questions.length !== Object.keys(expected).length ||
      // An older client sends no texts; its answer to a replaced question names another id. The
      // mobile app keeps such answers and sends them along with those to all questions of now.
      (Object.keys(answers).some((id) => !questions.some((q) => q.id === id)) &&
        questions.some((q) => !answers[q.id])) ||
      questions.some((q) => !Object.hasOwn(expected, q.id) || expected[q.id] !== q.text)
    ) {
      throw createError({ statusCode: 409, data: { questions, status: checkin.status } })
    }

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
