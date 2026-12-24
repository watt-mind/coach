const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }

// Numbers with a unit or a training term: 0.980 VI, 66 rpm, -22 min, 250W, 10.5km.
const MEASUREMENT =
  /(?<![\w.])-?\d+(?:\.\d+)?\s*(?:(?:VI|EF|IF|rpm|min|sec|W|bpm|km|m|kJ|kg|TSS|CTL|ATL|TSB)\b|%)/g

/** Text of the AI analysis without its `**bold**` markers. */
export function plainAnalysisText(text?: string | null): string {
  return (text ?? '').replace(/\*\*(.+?)\*\*/g, '$1')
}

/** Safe HTML of a sentence from the AI analysis, with its measurements highlighted. */
export function analysisTextHtml(text?: string | null): string {
  return plainAnalysisText(text)
    .replace(/[&<>"]/g, (character) => ESCAPES[character]!)
    .replace(MEASUREMENT, '<span class="font-semibold tabular-nums text-highlighted">$&</span>')
}
