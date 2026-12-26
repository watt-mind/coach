export interface TextPiece {
  text: string
  href?: string
}

const LINK = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi

/** Punctuation that ends the sentence, or a bracket that opened before the link, is not part of it. */
function trimLink(link: string) {
  let end = link.length
  while (end > 0) {
    const last = link[end - 1]!
    const isOpenBracket =
      last === ')' && link.slice(0, end).split(')').length > link.slice(0, end).split('(').length
    if (!isOpenBracket && !/[.,;:!?'*_~\]}]/.test(last)) break
    end -= 1
  }
  return link.slice(0, end)
}

/** Splits plain text at the web addresses in it, so that they can be shown as links. */
export function splitTextLinks(text: string): TextPiece[] {
  const pieces: TextPiece[] = []
  let shown = 0
  for (const match of text.matchAll(LINK)) {
    const link = trimLink(match[0])
    if (!/^(?:https?:\/\/|www\.)[^/.]/i.test(link)) continue
    if (match.index > shown) pieces.push({ text: text.slice(shown, match.index) })
    pieces.push({ text: link, href: /^www\./i.test(link) ? `https://${link}` : link })
    shown = match.index + link.length
  }
  if (shown < text.length) pieces.push({ text: text.slice(shown) })
  return pieces
}
