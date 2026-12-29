/**
 * The longest start of `text` that is made of whole characters and whose size is at most `max`. An
 * emoji of several code points counts as one character and stays whole.
 */
export function cutAtCharacters(
  text: string,
  max: number,
  sizeOf: (part: string) => number = (part) => part.length
): string {
  const characters: Iterable<string | { segment: string }> =
    typeof Intl.Segmenter === 'function' ? new Intl.Segmenter().segment(text) : text
  let size = 0
  let end = 0
  for (const character of characters) {
    const part = typeof character === 'string' ? character : character.segment
    size += sizeOf(part)
    if (size > max) break
    end += part.length
  }
  return text.slice(0, end)
}
