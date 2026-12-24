import type { FormError, FormErrorEvent } from '@nuxt/ui'

/** One error for each field that is empty, or that is named "email" and can't be an address. */
export function requiredFieldErrors<T extends string>(
  state: Record<T, string>,
  fields: readonly T[],
  text: { required: string; email: string }
): FormError<T>[] {
  return fields.flatMap((name) => {
    const value = state[name].trim()
    if (!value) return [{ name, message: text.required }]
    if (name === 'email' && !/^\S+@\S+\.\S+$/.test(value)) return [{ name, message: text.email }]
    return []
  })
}

/** Takes the visitor to the first field that needs attention. */
export function focusFirstError(event: FormErrorEvent) {
  const id = event.errors[0]?.id
  if (id) document.getElementById(id)?.focus()
}
