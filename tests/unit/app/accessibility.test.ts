import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'vue/compiler-sfc'

// The rules are explained in docs/04-guides/frontend-patterns.md, "Accessibility".
const APP = join(__dirname, '../../../app')

const SKIPPED = [/^(components|pages)\/(admin|debug)\//]

type Node = {
  type: number
  tag: string
  content?: any
  props?: any[]
  children?: Node[]
  loc: { start: { line: number }; source: string }
}

const templates = ['components', 'layouts', 'pages']
  .flatMap((dir) =>
    readdirSync(join(APP, dir), { recursive: true, encoding: 'utf8' }).map((file) =>
      join(dir, file).replaceAll('\\', '/')
    )
  )
  .filter((file) => file.endsWith('.vue') && !SKIPPED.some((pattern) => pattern.test(file)))
  .map((file) => {
    const { descriptor } = parse(readFileSync(join(APP, file), 'utf8'))
    return { file, root: descriptor.template?.ast as unknown as Node | undefined }
  })

const attribute = (node: Node, name: string) =>
  node.props?.find(
    (prop) =>
      (prop.type === 6 && prop.name === name) ||
      (prop.type === 7 && prop.name === 'bind' && prop.arg?.content === name)
  )
const attributeText = (node: Node, name: string): string => {
  const found = attribute(node, name)
  return (found?.type === 6 ? found.value?.content : found?.exp?.content) ?? ''
}
const handler = (node: Node, name: string) =>
  node.props?.find((prop) => prop.type === 7 && prop.name === 'on' && prop.arg?.content === name)
const directive = (node: Node, name: string) =>
  node.props?.find((prop) => prop.type === 7 && prop.name === name)
const hasAny = (node: Node, names: string[]) =>
  names.some((name) => attribute(node, name)) ||
  // v-bind="object" may bring the name.
  node.props?.some((prop) => prop.type === 7 && prop.name === 'bind' && !prop.arg)

/** Goes through all elements and returns "file:line tag" of those that break the rule. */
function find(rule: (node: Node, ancestors: Node[], root: Node) => unknown) {
  const found: string[] = []
  for (const { file, root } of templates) {
    if (!root) continue
    const walk = (node: Node, ancestors: Node[]) => {
      if (node.type === 1) {
        if (rule(node, ancestors, root)) {
          found.push(`${file}:${node.loc.start.line} <${node.tag}>`)
        }
        ancestors = [...ancestors, node]
      }
      node.children?.forEach((child) => walk(child, ancestors))
    }
    walk(root, [])
  }
  return found
}

function hasText(node: Node): boolean {
  return (node.children ?? []).some((child) => {
    if (child.type === 2) return child.content.trim() !== ''
    if (child.type === 5) return true
    if (child.type !== 1 || /Icon$/.test(child.tag)) return false
    if (child.tag === 'img') return Boolean(attribute(child, 'alt'))
    return /^[A-Z]|^slot$/.test(child.tag) || hasText(child)
  })
}

const FIELDS =
  /^(input|select|textarea|U(Input|InputNumber|InputMenu|InputDate|Select|SelectMenu|Textarea|Switch|Checkbox|Slider|RadioGroup|Progress))$/
const NAMES = ['aria-label', 'aria-labelledby', 'title']

describe('accessibility of the templates', () => {
  it('makes everything clickable work with the keyboard', () => {
    const found = find((node) => {
      const click = handler(node, 'click')
      if (!click?.exp || /^\s*\$event\.\w+\(?\)?\s*$/.test(click.exp.content)) return false
      if (!/^([a-z].*|U(Icon|Card|Badge|Avatar))$/.test(node.tag)) return false
      if (/^(a|button|input|select|textarea|label|summary|component|slot|template)$/.test(node.tag))
        return false
      if (directive(node, 'press')) return false
      // Rows and cards with a link or button for the same thing inside mark themselves.
      return !attribute(node, 'data-mouse-shortcut')
    })
    expect(found).toEqual([])
  })

  it('gives every icon-only button a name', () => {
    const found = find(
      (node) =>
        /^(UButton|button)$/.test(node.tag) &&
        !hasAny(node, [...NAMES, 'label']) &&
        !directive(node, 'text') &&
        !hasText(node)
    )
    expect(found).toEqual([])
  })

  it('gives every form field and progress bar a name', () => {
    const found = find((node, ancestors, root) => {
      if (!FIELDS.test(node.tag) || hasAny(node, [...NAMES, 'label', 'legend'])) return false
      if (/hidden|submit/.test(attributeText(node, 'type'))) return false
      if (/(^|\s)hidden(\s|$)/.test(attributeText(node, 'class'))) return false
      // Spam traps: out of reach for the keyboard and for screen readers.
      if (attributeText(node, 'aria-hidden') === 'true' && attributeText(node, 'tabindex') === '-1')
        return false
      if (ancestors.some((parent) => parent.tag === 'label')) return false
      if (ancestors.some((parent) => parent.tag === 'UFormField' && hasAny(parent, ['label'])))
        return false
      const id = attributeText(node, 'id')
      return !(
        id &&
        new RegExp(`:?for="${id.replace(/[$()*+.?[\\\]^{|}]/g, '\\$&')}"`).test(root.loc.source)
      )
    })
    expect(found).toEqual([])
  })

  it('gives every dialog a title', () => {
    const found = find(
      (node) =>
        /^(UModal|USlideover|UDrawer)$/.test(node.tag) &&
        !hasAny(node, ['title']) &&
        !node.children?.some((child) => directive(child, 'slot')?.arg?.content === 'title')
    )
    expect(found).toEqual([])
  })

  it('names every column of a table', () => {
    expect(find((node) => node.tag === 'th' && !hasText(node))).toEqual([])
  })

  it('keeps the text of notices readable: their text colors need a light background', () => {
    expect(readFileSync(join(APP, 'app.config.ts'), 'utf8')).toMatch(
      /\balert: \{[\s\S]*?defaultVariants: \{ variant: 'soft' \}/
    )
    expect(
      find((node) => node.tag === 'UAlert' && /solid/.test(attributeText(node, 'variant')))
    ).toEqual([])
  })
})
