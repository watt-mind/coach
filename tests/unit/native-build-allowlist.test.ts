import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../..')

describe('pnpm settings (CW-598)', () => {
  it('stay in pnpm-workspace.yaml, the only file pnpm 11 reads them from', () => {
    const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))

    for (const key of ['pnpm', 'overrides', 'onlyBuiltDependencies']) {
      expect(manifest).not.toHaveProperty(key)
    }
    const npmrc = resolve(root, '.npmrc')
    if (existsSync(npmrc)) {
      expect(readFileSync(npmrc, 'utf8')).not.toContain('only-built-dependencies')
    }
  })
})
