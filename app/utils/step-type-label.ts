const lettersOnly = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/** True when a step's type adds nothing to its name: "Warm-up" of type "Warmup". */
export function stepTypeRepeatsName(
  name: string | null | undefined,
  type: string | null | undefined,
  label = ''
) {
  if (!type) return true
  const plainName = lettersOnly(name || '')
  return plainName === lettersOnly(type) || plainName === lettersOnly(label)
}
