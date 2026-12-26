import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import backup from '../../../cli/db/backup'

const mocks = vi.hoisted(() => ({
  docker: vi.fn(),
  remove: vi.fn(),
  close: vi.fn(),
  open: vi.fn()
}))
vi.mock('child_process', () => ({ execFileSync: mocks.docker }))
vi.mock('fs', () => ({
  mkdirSync: vi.fn(),
  openSync: mocks.open,
  closeSync: mocks.close,
  statSync: () => ({ size: 100 }),
  rmSync: mocks.remove
}))
vi.mock('dotenv/config', () => ({}))
const previous = process.exitCode
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('DATABASE_URL', 'postgresql://mock:fake@localhost:5432/example')
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks.docker.mockReturnValueOnce('watts-postgres\n')
  mocks.open.mockReturnValue(47)
})
afterEach(() => {
  vi.unstubAllEnvs()
  process.exitCode = previous
})
it.each([
  ['plain', '-Fp'],
  ['tar', '-Ft'],
  ['custom', '-Fc']
])('streams %s to a file', async (format, flag) => {
  await backup.parseAsync(['--format', format!], { from: 'user' })
  expect(mocks.docker.mock.calls[1]![1]).toContain(flag)
  expect(mocks.docker.mock.calls[1]![2].stdio[1]).toBe(47)
  expect(mocks.close).toHaveBeenCalledWith(47)
  expect(mocks.remove).not.toHaveBeenCalled()
})
it('copies a directory dump before cleaning the temporary container directory', async () => {
  await backup.parseAsync(['--format', 'directory'], { from: 'user' })
  const dump = mocks.docker.mock.calls[1]![1]
  expect(dump).toContain('-Fd')
  const directory = dump[dump.indexOf('-f') + 1]
  expect(mocks.docker.mock.calls[2]![1]).toEqual([
    'cp',
    `watts-postgres:${directory}/.`,
    expect.stringMatching(/\.dir$/)
  ])
  expect(mocks.docker.mock.calls[3]![1].at(-1)).toBe(directory)
})
it('does not unlink a path it failed to create', async () => {
  mocks.open.mockImplementationOnce(() => {
    throw new Error('open')
  })
  await backup.parseAsync(['--format', 'tar'], { from: 'user' })
  expect(process.exitCode).toBe(1)
  expect(mocks.remove).not.toHaveBeenCalled()
})
