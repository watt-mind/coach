import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

/**
 * The packages allowed to run install scripts are listed in three files (CW-650).
 */
const read = (file: string) => readFileSync(resolve(__dirname, '../..', file), 'utf8')

const fromNpmrc = (text: string) =>
  [...text.matchAll(/^only-built-dependencies\[\]=(.+)$/gm)].map((match) => match[1]!.trim())

const fromWorkspace = (text: string) =>
  Object.entries(parse(text).allowBuilds as Record<string, boolean>)
    .filter(([, allowed]) => allowed === true)
    .map(([name]) => name)

const fromPackageJson = (text: string) => JSON.parse(text).onlyBuiltDependencies as string[]

/** Names each package that some list has and another lacks. */
function drift(lists: Record<string, string[]>) {
  const all = [...new Set(Object.values(lists).flat())].sort()
  return all.flatMap((name) => {
    const missing = Object.keys(lists).filter((file) => !lists[file]!.includes(name))
    return missing.length ? [`${name} is missing from ${missing.join(' and ')}`] : []
  })
}

describe('native build allowlist', () => {
  it('reports additions and removals, ignoring disallowed entries', () => {
    const lists = {
      '.npmrc': fromNpmrc('; note\nonly-built-dependencies[]=a\nonly-built-dependencies[]=b\n'),
      'pnpm-workspace.yaml': fromWorkspace('allowBuilds:\n  a: true\n  b: true\n  c: false\n'),
      'package.json': fromPackageJson('{"onlyBuiltDependencies":["b","a"]}')
    }
    expect(drift(lists)).toEqual([])
    expect(drift({ ...lists, 'package.json': ['a', 'd'] })).toEqual([
      'b is missing from package.json',
      'd is missing from .npmrc and pnpm-workspace.yaml'
    ])
  })

  it('is the same in all three files', () => {
    expect(
      drift({
        '.npmrc': fromNpmrc(read('.npmrc')),
        'pnpm-workspace.yaml': fromWorkspace(read('pnpm-workspace.yaml')),
        'package.json': fromPackageJson(read('package.json'))
      })
    ).toEqual([])
  })
})
