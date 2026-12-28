const SECTION_HEADER = /^(?:Warmup|Cooldown|Main Set|Intervls|Workout)$/i
const isRepeat = (line: string) => /^(?:-\s*)?\d+\s*x$/i.test(line)

/** The lines of a description that the text editor shows above the steps, with their positions. */
function shownLines(description: string) {
  const shown: { index: number; line: string }[] = []
  for (const [index, raw] of description.split('\n').entries()) {
    const line = raw.trim()
    if (isRepeat(line)) break
    if (line && line !== '[CoachWatts]' && !line.startsWith('-')) shown.push({ index, line })
  }
  return shown
}

/** The free text above the first step. Section headers belong to the steps, unless described. */
function readPreamble(text: string, described: Set<string>) {
  const lines: string[] = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line.startsWith('-') || isRepeat(line)) break
    if (!line || line === '[CoachWatts]') continue
    if (!SECTION_HEADER.test(line) || described.has(line.toLowerCase())) lines.push(line)
  }
  return lines
}

const isSame = (first: string[], second: string[]) =>
  first.length === second.length && first.every((line, index) => line === second[index])

/**
 * The description after an edit in the text editor, which shows it above the steps. `openedText` is
 * the text that the editor started with: only a difference to it is an edit.
 *
 * Undefined when the athlete did not change it, `'changed'` when it is no longer the one that was
 * opened. The editor leaves out blank lines and lines with a dash; those stay where they are.
 */
export function editedDescription(
  description: string | null | undefined,
  openedText: string,
  text: string
): { description: string } | 'changed' | undefined {
  const current = description || ''
  const shown = shownLines(current)
  const described = new Set(shown.map(({ line }) => line.toLowerCase()))
  const edited = readPreamble(text, described)

  // Without steps the editor opens empty and does not show the description.
  if (!openedText.trim()) {
    if (!edited.length) return undefined
    return { description: [current.trimEnd(), ...edited].filter(Boolean).join('\n') }
  }

  const opened = readPreamble(openedText, described)
  if (isSame(opened, edited)) return undefined
  const lines = shown.map(({ line }) => line)
  if (!isSame(opened, lines)) return 'changed'

  let start = 0
  while (start < lines.length && start < edited.length && lines[start] === edited[start]) start++
  let kept = 0
  while (
    kept < lines.length - start &&
    kept < edited.length - start &&
    lines[lines.length - 1 - kept] === edited[edited.length - 1 - kept]
  )
    kept++

  const removed = shown.slice(start, shown.length - kept).map(({ index }) => index)
  const added = edited.slice(start, edited.length - kept)
  const result: string[] = []
  // New lines take the place of the removed ones, or follow the last line before them.
  const at = removed[0] ?? (start > 0 ? shown[start - 1]!.index + 1 : 0)
  const source = current.split('\n')
  for (let index = 0; index <= source.length; index++) {
    if (index === at) result.push(...added)
    if (index < source.length && !removed.includes(index)) result.push(source[index]!)
  }
  return { description: result.join('\n').trim() }
}
