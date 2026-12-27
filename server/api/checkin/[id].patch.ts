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
  expectedQuestions: z.array(z.record(z.any())).optional(),
  userNotes: z.string().trim().max(1000).nullable().optional()
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['health:write'])
  const id = getRouterParam(event, 'id')
  const body = bodySchema.parse(await readBody(event))

  if (!id) {
    throw createError({ statusCode: 400, message: 'Missing check-in id' })
  }

  type Question = z.infer<typeof questionSchema>
  let initial: Question[] | undefined
  for (let attempt = 1; ; attempt++) {
    const checkin = await dailyCheckinRepository.findById(id)
    if (!checkin) throw createError({ statusCode: 404, message: 'Check-in not found' })
    if (checkin.userId !== user.id) throw createError({ statusCode: 403, message: 'Forbidden' })
    const current = checkin.questions as Question[]
    const conflict = () =>
      createError({ statusCode: 409, data: { questions: current, status: checkin.status } })
    if (attempt > 1 && body.expectedQuestions) throw conflict()

    // A legacy editor submits a complete list. On retry preserve concurrent
    // answers for the questions that this edit left unchanged.
    let questions = body.questions
    if (initial) {
      const before = new Map(initial.map((q) => [q.id, q]))
      const edits = new Map(body.questions.map((q) => [q.id, q]))
      const changed = (edit: Question, original: Question) =>
        (edit.answer ?? null) !== (original.answer ?? null)
      // A deletion only shortens the original list. Regeneration can reuse ids.
      if (current.some((q) => before.get(q.id)?.text !== q.text)) {
        const texts = new Map(current.map((q) => [q.id, q.text]))
        for (const edit of body.questions) {
          const original = before.get(edit.id)
          if (original && changed(edit, original) && texts.get(edit.id) !== original.text)
            throw conflict()
        }
      }
      questions = current.flatMap((q) => {
        const original = before.get(q.id)
        if (!original || original.text !== q.text) return [q]
        const edit = edits.get(q.id)
        if (!edit) return []
        return [changed(edit, original) ? edit : q]
      })
    }
    initial ??= current
    try {
      return await dailyCheckinRepository.update(
        id,
        {
          // An editor can leave out why a question was asked
          questions: questions.map((q) => {
            const stored = current.find(({ id, text }) => id === q.id && text === q.text)
            const merged = { ...stored, ...q }
            // Without `expectedQuestions` an empty answer can be one that was given elsewhere
            // after this editor was opened.
            if (!body.expectedQuestions && !merged.answer && stored?.answer) {
              merged.answer = stored.answer
            }
            return merged
          }),
          userNotes: body.userNotes === undefined ? undefined : body.userNotes || null,
          status: 'COMPLETED'
        },
        body.expectedQuestions ?? checkin.questions
      )
    } catch (error) {
      if (attempt >= 5 || (error as { code?: string }).code !== 'P2025') throw error
    }
  }
})
