import { describe, expect, it } from 'vitest'
import { discordMessage } from '../../../scripts/deploy/discord-release'

const note = (content: string) => ({
  version: 'v1.2.3',
  date: '2026-12-28',
  title: 'Better plans',
  content
})

describe('discordMessage', () => {
  it('posts the whole notes with a link to the changelog, and pings nobody', () => {
    expect(
      discordMessage(note('### New\n\n- **Plans.** See [settings](/settings). @everyone'))
    ).toEqual({
      embeds: [
        {
          title: 'v1.2.3: Better plans',
          url: 'https://coachwatts.com/changelog#v1.2.3',
          description:
            '### New\n\n- **Plans.** See [settings](https://coachwatts.com/settings). @everyone',
          color: 0x28a745
        }
      ],
      allowed_mentions: { parse: [] }
    })
  })

  it('cuts notes that are too long for Discord after a whole line', () => {
    const line = `- ${'x'.repeat(97)}\n`
    const description = discordMessage(note(line.repeat(60))).embeds[0]!.description
    expect(description.length).toBeLessThanOrEqual(4096)
    const [list, link] = description.split('\n\n')
    expect(list!.split('\n').every((entry) => entry === line.trim())).toBe(true)
    expect(list!.split('\n')).toHaveLength(40)
    expect(link).toBe('[Read all changes](https://coachwatts.com/changelog#v1.2.3)')
  })

  it('leaves no heading without entries at the cut', () => {
    const content = `- ${'x'.repeat(3950)}\n\n### Fixed\n\n- ${'y'.repeat(500)}`
    const description = discordMessage(note(content)).embeds[0]!.description
    expect(description).not.toContain('### Fixed')
    expect(description).toMatch(/x\n\n\[Read all changes\]/)
  })
})
