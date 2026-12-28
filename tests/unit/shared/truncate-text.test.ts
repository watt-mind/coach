import { afterEach, describe, expect, it, vi } from 'vitest'
import { cutAtCharacters } from '../../../shared/truncate-text'
import { notesFirstLine } from '../../../app/utils/publicRichText'

afterEach(() => vi.unstubAllGlobals())

describe('cutAtCharacters', () => {
  it('leaves out a character that does not fit as a whole', () => {
    expect(cutAtCharacters('ab🚴cd', 3)).toBe('ab')
    expect(cutAtCharacters('ab🚴cd', 4)).toBe('ab🚴')
    expect(cutAtCharacters('a👨‍👩‍👧b', 5)).toBe('a')
    expect(cutAtCharacters('short', 50)).toBe('short')
  })

  it('counts bytes when asked to', () => {
    const bytes = (part: string) => new TextEncoder().encode(part).length
    expect(cutAtCharacters('Hügel', 2, bytes)).toBe('H')
    expect(cutAtCharacters('Hügel', 3, bytes)).toBe('Hü')
  })

  it('keeps surrogate pairs whole without Intl.Segmenter', () => {
    vi.stubGlobal('Intl', {})
    expect(cutAtCharacters('ab🚴cd', 3)).toBe('ab')
  })

  it('cuts the first line of notes between characters', () => {
    expect(notesFirstLine(`${'a'.repeat(499)}🚴 and more`)).toBe('a'.repeat(499))
  })
})
