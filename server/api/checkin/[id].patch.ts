import { z } from 'zod/v3'
import { requireAuth } from '../../utils/auth-guard'
import { dailyCheckinRepository } from '../../utils/repositories/dailyCheckinRepository'

const questionSchema = z.object({
  id: z.string(),
  text: z.string(),
  reasoning: z.string().optional(),
  answer: z.enum(['YES', 'NO']).nullable().optional()
})

const bodySchema = z.object({
  questions: z.array(questionSchema),
  // The answers the athlete saw on questions they removed
  seenAnswers: z.record(z.string(), z.enum(['YES', 'NO'])).optional(),
  userNotes: z.string().trim().max(1000).nullable().optional()
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['health:write'])
  const id = getRouterParam(event, 'id')
  const body = bodySchema.parse(await readBody(event))

  if (!id) {
    throw createError({ statusCode: 400, message: 'Missing check-in id' })
  }

  for (let attempt = 1; ; attempt++) {
    const checkin = await dailyCheckinRepository.findById(id)

    if (!checkin) {
      throw createError({ statusCode: 404, message: 'Check-in not found' })
    }

    if (checkin.userId !== user.id) {
      throw createError({ statusCode: 403, message: 'Forbidden' })
    }

    // The editor can be older than what is stored: it may only remove questions, never bring
    // one back or replace its text, and it must have seen an answer to remove it.
    const stored = checkin.questions as { id: string; text: string; answer?: string | null }[]
    const byId = new Map(stored.map((q) => [q.id, q]))
    const sent = new Set(body.questions.map((q) => q.id))
    const isStale =
      body.questions.some((q) => byId.get(q.id)?.text !== q.text) ||
      stored.some((q) => !sent.has(q.id) && q.answer && body.seenAnswers?.[q.id] !== q.answer)
    if (isStale) {
      throw createError({ statusCode: 409, data: { questions: stored, status: checkin.status } })
    }

    try {
      return await dailyCheckinRepository.update(
        id,
        {
          // No answer means unchanged here, so an answer saved elsewhere stays
          questions: body.questions.map((q) => ({
            ...byId.get(q.id)!,
            ...(q.answer ? { answer: q.answer } : {})
          })),
          // An omitted note is left alone, an empty one clears the saved note
          userNotes: body.userNotes === undefined ? undefined : body.userNotes || null,
          status: 'COMPLETED'
        },
        checkin.questions
      )
    } catch (error) {
      if (attempt >= 5 || (error as { code?: string }).code !== 'P2025') throw error
    }
  }
})
