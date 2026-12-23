import { resolve } from 'node:path'
import { getFileInfo } from 'prettier'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../..')
const ignored = async (file: string) =>
  (await getFileInfo(resolve(root, file), { ignorePath: resolve(root, '.prettierignore') })).ignored

describe('.prettierignore', () => {
  it('leaves the lockfile to pnpm and still formats hand-written YAML', async () => {
    expect(await ignored('pnpm-lock.yaml')).toBe(true)
    expect(await ignored('pnpm-workspace.yaml')).toBe(false)
  })
})
