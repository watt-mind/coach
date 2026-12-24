import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { findUntranslated } from '../../../cli/translations/untranslated'

let root = ''
const write = (lang: string, ns: string, messages: object) => {
  mkdirSync(join(root, lang), { recursive: true })
  writeFileSync(join(root, lang, `${ns}.json`), JSON.stringify(messages))
}

describe('translations untranslated', () => {
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('lists missing and empty texts, also nested ones and whole missing files', () => {
    root = mkdtempSync(join(tmpdir(), 'i18n-'))
    write('en', 'common', { a: 'A', b: 'B', nav: { home: 'Home' } })
    write('en', 'goals', { title: 'Goals' })
    write('de', 'common', { a: 'A', b: '' })

    expect(Object.fromEntries(findUntranslated(root, 'de'))).toEqual({
      common: ['b', 'nav.home'],
      goals: ['title']
    })
    expect([...findUntranslated(root, 'de', 'goals').keys()]).toEqual(['goals'])
  })

  it('leaves out the English-only admin texts unless asked for them', () => {
    root = mkdtempSync(join(tmpdir(), 'i18n-'))
    write('en', 'admin-stats', { title: 'Stats' })

    expect([...findUntranslated(root, 'de')]).toEqual([])
    expect([...findUntranslated(root, 'de', 'admin-stats').keys()]).toEqual(['admin-stats'])
  })
})
