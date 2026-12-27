import { describe, expect, it } from 'vitest'
import { splitTextLinks } from '../../../../app/utils/text-links'

describe('splitTextLinks', () => {
  it('leaves text without a link as it is', () => {
    const text = 'pace <target> was 5:00\n<b>easy</b> *run*'
    expect(splitTextLinks(text)).toEqual([{ text }])
  })

  it('links addresses without the punctuation around them', () => {
    expect(splitTextLinks('See https://a.example/x?y=1, or (www.b.example/c_(d)).')).toEqual([
      { text: 'See ' },
      { text: 'https://a.example/x?y=1', href: 'https://a.example/x?y=1' },
      { text: ', or (' },
      { text: 'www.b.example/c_(d)', href: 'https://www.b.example/c_(d)' },
      { text: ').' }
    ])
  })

  it('links nothing but web addresses', () => {
    expect(splitTextLinks('javascript:alert(1) https:// www.')).toEqual([
      { text: 'javascript:alert(1) https:// www.' }
    ])
  })
})
