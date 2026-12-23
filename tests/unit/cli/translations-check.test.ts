import { beforeEach, describe, expect, it, vi } from 'vitest'

import checkCommand from '../../../cli/translations/check'

const mocks = vi.hoisted(() => ({ execFileSync: vi.fn(), execSync: vi.fn(() => '') }))
vi.mock('child_process', () => ({ ...mocks, default: mocks }))

describe('translations check', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(process, 'exit').mockImplementation((() => {
      throw new Error('exit')
    }) as any)
  })

  it('runs the extraction check', async () => {
    await checkCommand.parseAsync(['node', 'check', '--patterns', 'app/a.vue'])

    expect(mocks.execFileSync).toHaveBeenCalledWith(
      'npx',
      ['tolgee', 'extract', 'check', '--patterns', 'app/a.vue'],
      { stdio: 'inherit' }
    )
  })
})
