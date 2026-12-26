/**
 * A browser that translates the page (Chrome's "Translate this page") takes the text nodes out of
 * the document and puts <font> elements in their place. Vue still holds the old text nodes and
 * inserts new elements before them. The browser refuses that with a NotFoundError, and the page
 * breaks. This remembers which <font> took the place of which text and inserts before the <font>.
 * Any other insert before a node that is somewhere else fails as usual.
 *
 * The app itself has no <font> elements. The translator runs apart from the page's scripts, so an
 * observer is the only way to see what it does.
 */
export function keepTranslatedPagesWorking() {
  const replacements = new WeakMap<Node, Node>()
  const observer = new MutationObserver((records) => rememberReplacements(records, replacements))
  observer.observe(document, { childList: true, subtree: true })

  const insertBefore = Node.prototype.insertBefore
  Node.prototype.insertBefore = function <T extends Node>(this: Node, child: T, ref: Node | null) {
    if (ref && ref.parentNode !== this) {
      rememberReplacements(observer.takeRecords(), replacements)
      ref = placeInTranslation(this, ref, replacements) ?? ref
    }
    return insertBefore.call(this, child, ref) as T
  }

  return () => {
    observer.disconnect()
    Node.prototype.insertBefore = insertBefore
  }
}

const isFont = (node: Node | null | undefined): node is Node => node?.nodeName === 'FONT'

const usedFonts = new WeakSet<Node>()

function rememberReplacements(records: MutationRecord[], replacements: WeakMap<Node, Node>) {
  records.forEach((record, index) => {
    for (const node of record.removedNodes) {
      if (node.nodeType !== Node.TEXT_NODE && !isFont(node)) continue
      // The <font> comes in the same step, in a step before, or in the next one.
      const next = records[index + 1]
      const fonts = [
        onlyNode(record.addedNodes),
        record.previousSibling,
        record.nextSibling,
        next?.target === record.target ? onlyNode(next.addedNodes) : null
      ]
        .filter(isFont)
        .filter((candidate) => candidate !== node)
      // The one next to it may belong to the text beside this one.
      const font = fonts.find((candidate) => !usedFonts.has(candidate)) ?? fonts[0]
      if (!font) continue
      usedFonts.add(font)
      replacements.set(node, font)
    }
  })
}

/** A translation swaps one node at a time; anything larger is the app replacing its own content. */
const onlyNode = (nodes: NodeList) => (nodes.length === 1 ? nodes[0] : null)

/** The child of `parent` that now stands where `ref` was, if the translation moved it. */
function placeInTranslation(parent: Node, ref: Node, replacements: WeakMap<Node, Node>) {
  const seen = new Set<Node>()
  let current: Node | null | undefined = ref
  while (current && !seen.has(current)) {
    if (current.parentNode === parent) return isFont(current) ? current : null
    seen.add(current)
    // Either the text was moved into the <font>, or the <font> stands in for it.
    current = isFont(current.parentNode) ? current.parentNode : replacements.get(current)
  }
  return null
}
