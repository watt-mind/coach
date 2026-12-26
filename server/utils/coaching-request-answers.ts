type FormField = {
  id: string
  type?: string
  options?: Array<{ id: string; label: string; value: string }>
}

/**
 * A request stores the value behind a choice, such as "beginner". This adds the choice's own
 * label from the coach's form, so that the coach reads what the athlete chose.
 */
export function withAnswerLabels<T extends { answers?: unknown }>(
  requests: T[],
  fields: FormField[]
) {
  const fieldById = new Map(fields.map((field) => [field.id, field]))
  return requests.map((request) => ({
    ...request,
    answers: (Array.isArray(request.answers) ? request.answers : []).map((answer: any) => {
      const option = fieldById
        .get(answer?.fieldId)
        ?.options?.find(({ value }) => value === answer.answer)
      return option ? { ...answer, optionId: option.id, optionLabel: option.label } : answer
    })
  }))
}
