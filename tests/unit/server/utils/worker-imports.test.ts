import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { assertSessionAction } from '../../../../server/utils/planned-session-action'

/** Every file that the worker loads, also through the chat that runs in it. */
function workerFiles() {
  const resolve = (from: string, path: string) => {
    const base = path.startsWith('.')
      ? join(dirname(from), path)
      : path.startsWith('#shared/')
        ? path.replace('#shared/', 'shared/')
        : null
    return (
      base &&
      ['', '.ts', '/index.ts']
        .map((end) => base + end)
        .find((file) => existsSync(file) && statSync(file).isFile())
    )
  }
  const files = new Set([
    'cli/worker/start.ts',
    ...readdirSync('trigger')
      .filter((name) => name.endsWith('.ts') && !name.includes('.test.'))
      .map((name) => join('trigger', name))
  ])
  for (const file of files) {
    for (const [, path] of readFileSync(file, 'utf8').matchAll(
      /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g
    )) {
      const found = resolve(file, path!)
      if (found) files.add(found)
    }
  }
  return [...files]
}

// Nitro imports it by itself, the worker does not.
it('imports createError in every file that the worker runs', () => {
  const files = workerFiles()
  expect(files).toContain('server/utils/planned-session-action.ts')
  const missing = files.filter((file) => {
    const code = readFileSync(file, 'utf8')
    return (
      /(?<![.\w])createError\(/.test(code) &&
      !/import\s*\{[^}]*\bcreateError\b[^}]*\}\s*from\s*'h3'/.test(code)
    )
  })
  expect(missing).toEqual([])
})

it('refuses to skip a note outside of Nitro', () => {
  expect(() => assertSessionAction({ category: 'Note', date: new Date() })).toThrow(
    expect.objectContaining({ statusCode: 409 })
  )
})
