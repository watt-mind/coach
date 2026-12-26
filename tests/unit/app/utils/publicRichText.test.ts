// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import {
  notesFirstLine,
  renderSafeNotes,
  renderSafeInlineMarkdown,
  renderSafeMarkdown,
  serializeJsonLd
} from '../../../../app/utils/publicRichText'

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html').body

describe('notes', () => {
  it('keeps the line breaks as they were typed', () => {
    expect(parse(renderSafeNotes('one\ntwo')).querySelectorAll('br')).toHaveLength(1)
  })

  it.each([
    ['<heavy> & slow', '<heavy> & slow'],
    ['## Felt **good**\nmore', 'Felt good'],
    ['> *quoted* and _this_', 'quoted and this'],
    ['- 5 * 3 * 2 snake_case_name', '5 * 3 * 2 snake_case_name'],
    ['see [the plan](https://example.com)', 'see the plan'],
    ['3 \\* 5', '3 * 5'],
    [null, '']
  ])('reads the first line of %j as %j', (notes, line) => {
    expect(notesFirstLine(notes)).toBe(line)
  })
})

describe('publicRichText', () => {
  it('renders markdown images with safe attributes', () => {
    const html = renderSafeMarkdown('![Coach photo](https://example.com/coach.jpg)')

    expect(html).toContain('<img')
    expect(html).toContain('src="https://example.com/coach.jpg"')
    expect(html).toContain('alt="Coach photo"')
    expect(html).toContain('loading="lazy"')
  })

  it('rejects unsafe image urls', () => {
    const html = renderSafeMarkdown('![Coach photo](javascript:alert(1))')

    expect(html).not.toContain('<img')
  })

  it('escapes raw html while preserving markdown formatting', () => {
    const html = renderSafeMarkdown('<script>alert(1)</script>\n\n**Bold**')

    expect(html).not.toContain('<script>')
    expect(html).toContain('<strong>Bold</strong>')
  })

  it.each([
    '<b>text</b>',
    'before <i class="x">text</i> after',
    '> <b>text</b>',
    '**<b>text</b>**',
    '| a |\n|---|\n| <b>text</b> |',
    '[<b>text</b>](https://example.com)',
    'a <pre> <b class="x">text',
    '- a <code> <b class="x" text',
    '# a <kbd> <b text'
  ])('keeps typed tags as text: %s', (note) => {
    const body = parse(renderSafeMarkdown(note))

    expect(body.querySelector('b, i, pre, code, kbd')).toBeNull()
    expect(body.textContent).toContain('<')
  })

  it.each([renderSafeMarkdown, renderSafeInlineMarkdown])(
    'writes only the attributes of the image and the link',
    (render) => {
      const text = '![a](https://a%22b=c//x "t") [l](https://a%22b=c//x "Tom\'s & co")'
      const body = parse(render(text))

      for (const element of body.querySelectorAll('img, a')) {
        expect(['alt', 'decoding', 'href', 'loading', 'rel', 'src', 'title']).toEqual(
          expect.arrayContaining(element.getAttributeNames())
        )
      }
    }
  )

  it.each([
    '[see <ftp://example.com/a> here](https://example.com)',
    '[see <https://example.com> here](ftp://example.com/a)',
    '[![a](https://example.com/a.png)](ftp://example.com/a)'
  ])('checks the address of every link in %s', (text) => {
    for (const link of parse(renderSafeMarkdown(text)).querySelectorAll('a')) {
      expect(link.getAttribute('href')).toBe('https://example.com/')
    }
  })

  it('keeps the Markdown of notes', () => {
    const body = parse(
      renderSafeMarkdown(
        '# Title\n\n> quote & more\n\n1. one\n\n`a < b`\n\n[link](https://example.com/?a=1&b=2 "Tom\'s & co") [mail](mailto:a@example.com) [other](ftp://example.com)'
      )
    )

    expect(body.querySelector('h1')?.textContent).toBe('Title')
    expect(body.querySelector('blockquote p')?.textContent).toBe('quote & more')
    expect(body.querySelector('ol li')?.textContent).toBe('one')
    expect(body.querySelector('code')?.textContent).toBe('a < b')
    const [link, mail, ...others] = body.querySelectorAll('a')
    expect(link?.getAttribute('href')).toBe('https://example.com/?a=1&b=2')
    expect(link?.getAttribute('title')).toBe("Tom's & co")
    expect(mail?.getAttribute('href')).toBe('mailto:a@example.com')
    expect(others).toHaveLength(0)
  })

  it('writes the alternative text of an image without Markdown (CW-1250)', () => {
    const body = parse(
      renderSafeMarkdown('![A **bold** `view` & "sea"](https://example.com/a.png)')
    )
    expect(body.querySelector('img')?.getAttribute('alt')).toBe('A bold view & "sea"')
  })

  it('shows a text that is too long to parse as it was typed (CW-1250)', () => {
    expect(renderSafeMarkdown('**a** '.repeat(1000))).toContain('<strong>')
    expect(renderSafeMarkdown('**<a** '.repeat(10_000))).toMatch(/^\*\*&lt;a\*\* /)
  })

  it('shows a text that is nested too deep as it was typed', () => {
    expect(renderSafeMarkdown(null)).toBe('')
    expect(renderSafeMarkdown('>'.repeat(20_000))).toContain('&gt;&gt;')
  })

  it('allows relative paths while rejecting protocol-relative urls', () => {
    const allowed = parse(renderSafeMarkdown('[pricing](/pricing) ![img](/images/logo.png)'))
    expect(allowed.querySelector('a')?.getAttribute('href')).toBe('/pricing')
    expect(allowed.querySelector('img')?.getAttribute('src')).toBe('/images/logo.png')

    const rejected = parse(renderSafeMarkdown('[ext](//example.com/a) ![img](//example.com/a.png)'))
    expect(rejected.querySelector('a')).toBeNull()
    expect(rejected.querySelector('img')).toBeNull()
  })

  it('escapes angle brackets in serialized JSON-LD payloads', () => {
    const serialized = serializeJsonLd({ name: 'Run </script> 10k' })
    expect(serialized).not.toContain('<')
    expect(JSON.parse(serialized)).toEqual({ name: 'Run </script> 10k' })
  })
})
