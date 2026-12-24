import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const appDir = resolve(__dirname, '../../../app')
const i18nDir = join(appDir, 'i18n')
const plugin = readFileSync(join(appDir, 'plugins/tolgee.ts'), 'utf8')

describe('translation files', () => {
  it.each(readdirSync(i18nDir))('every %s namespace is loaded by the plugin', (locale) => {
    const unregistered = readdirSync(join(i18nDir, locale))
      .filter((file) => /^[\w-]+\.json$/.test(file))
      .map((file) => file.replace(/\.json$/, ''))
      .filter((ns) => {
        const name = plugin.match(
          new RegExp(`import (\\w+) from '\\.\\./i18n/${locale}/${ns}\\.json'`)
        )?.[1]
        return !name || !new RegExp(`['"]?${locale}:${ns}['"]?: ${name}\\b`).test(plugin)
      })
    expect(unregistered).toEqual([])
  })

  it('select options translate the label, never the value', () => {
    const offenders = readdirSync(appDir, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.vue'))
      .filter((file) =>
        /label: t\.value\([^)]*\), value: t\.value\(/.test(readFileSync(join(appDir, file), 'utf8'))
      )
    expect(offenders).toEqual([])
  })
})
