import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const { startWeekGeneration } = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  vi.stubGlobal('readBody', async () => undefined)
  return { startWeekGeneration: vi.fn(async (..._args: any[]) => ({ id: 'run-1' })) }
})
vi.mock('../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'user-1' } })
}))
vi.mock('../../../../server/utils/date', () => ({ getUserTimezone: async () => 'UTC' }))
vi.mock('../../../../server/utils/plans/start-week-generation', () => ({ startWeekGeneration }))

// `readBody` gives undefined for a request without a body.
describe('requests without a body', () => {
  it('plans the default 7 days (CW-1620)', async () => {
    const { default: handler } = await import('../../../../server/api/plans/generate.post')
    expect(await handler({} as any)).toMatchObject({ success: true })
    expect(startWeekGeneration.mock.calls[0]![0]).toMatchObject({ daysToPlan: 7 })
  })

  it('are never destructured without a fallback', () => {
    const root = 'server/api'
    const unsafe = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts'))
      .filter((file) => {
        const code = readFileSync(join(root, file), 'utf8')
        const [, name] = code.match(/(\w+|\})(?:: \w+)? = await readBody(?:<\w+>)?\(event\)/) ?? []
        if (!name || code.includes(`if (!${name} ||`)) return false
        return name === '}' || new RegExp(`\\} = ${name}\\s*\\n`).test(code)
      })
    expect(unsafe).toEqual([])
  })
})
