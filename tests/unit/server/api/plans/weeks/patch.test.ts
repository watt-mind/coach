import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getById, update, recoveryTargets, saveWeekOff } = vi.hoisted(() => ({
  getById: vi.fn(),
  update: vi.fn(),
  recoveryTargets: vi.fn(),
  saveWeekOff: vi.fn()
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', () => 'week-1')
vi.stubGlobal('readBody', async (event: any) => event.body)

vi.mock('../../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'user-1' })
}))
vi.mock('../../../../../../server/utils/repositories/trainingWeekRepository', () => ({
  trainingWeekRepository: { getById, update }
}))
vi.mock('../../../../../../server/utils/plans/change-week', () => ({
  recoveryTargets,
  saveWeekOff
}))

describe('PATCH /api/plans/weeks/:id (CW-1196)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getById.mockResolvedValue({
      volumeTargetMinutes: 300,
      tssTarget: 250,
      block: { plan: { id: 'plan-1', userId: 'user-1' } }
    })
  })

  it.each([
    [{ volumeTargetMinutes: 600 }, { volumeTargetMinutes: 600, tssTarget: 500 }],
    [{ tssTarget: 200 }, { tssTarget: 200 }],
    [
      { volumeTargetMinutes: 600, tssTarget: 300 },
      { volumeTargetMinutes: 600, tssTarget: 300 }
    ]
  ])('saves %j as %j', async (body, saved) => {
    const { default: handler } = await import('../../../../../../server/api/plans/weeks/[id].patch')
    await handler({ body } as any)
    expect(update).toHaveBeenCalledWith('week-1', saved)
  })

  it.each([
    [new Date('2026-12-01'), { focusLabel: 'Hills', tssTarget: 300 }],
    [new Date('2026-12-26'), { focusLabel: 'Hills' }]
  ])(
    'gives a week last changed on %s its usual load target (CW-1538)',
    async (updatedAt, saved) => {
      const { default: handler } =
        await import('../../../../../../server/api/plans/weeks/[id].patch')
      getById.mockResolvedValue({
        volumeTargetMinutes: 360,
        tssTarget: 100,
        updatedAt,
        block: { plan: { id: 'plan-1', userId: 'user-1' } }
      })
      await handler({ body: { focusLabel: 'Hills' } } as any)
      expect(update).toHaveBeenCalledWith('week-1', saved)
    }
  )

  it('removes the sessions of a week that is set to 0 hours, and of no other (CW-1516)', async () => {
    const { default: handler } = await import('../../../../../../server/api/plans/weeks/[id].patch')
    saveWeekOff.mockImplementation(async (_user, _week, _plan, save) => save('tx'))

    await handler({ body: { volumeTargetMinutes: 0 } } as any)
    expect(saveWeekOff).toHaveBeenCalledExactlyOnceWith(
      'user-1',
      expect.anything(),
      'plan-1',
      expect.any(Function)
    )
    expect(update).toHaveBeenCalledWith('week-1', { volumeTargetMinutes: 0, tssTarget: 0 }, 'tx')

    await handler({ body: { volumeTargetMinutes: 60 } } as any)
    await handler({ body: { tssTarget: 0 } } as any)
    expect(saveWeekOff).toHaveBeenCalledTimes(1)
  })

  it('fits the targets to another recovery state, unless they are sent too (CW-1516)', async () => {
    const { default: handler } = await import('../../../../../../server/api/plans/weeks/[id].patch')
    recoveryTargets.mockResolvedValue({ volumeTargetMinutes: 180, tssTarget: 150 })

    await handler({ body: { isRecovery: true } } as any)
    expect(update).toHaveBeenLastCalledWith('week-1', {
      isRecovery: true,
      volumeTargetMinutes: 180,
      tssTarget: 150
    })

    const typed = { isRecovery: true, volumeTargetMinutes: 240, tssTarget: 160 }
    await handler({ body: typed } as any)
    expect(update).toHaveBeenLastCalledWith('week-1', typed)
  })

  it('changes what follows from another focus, unless it is sent too', async () => {
    const { default: handler } = await import('../../../../../../server/api/plans/weeks/[id].patch')
    getById.mockResolvedValue({
      focusKey: 'AEROBIC_ENDURANCE',
      focusLabel: 'Aerobic Endurance',
      isRecovery: false,
      block: { plan: { id: 'plan-1', userId: 'user-1' } }
    })
    recoveryTargets.mockResolvedValue({ volumeTargetMinutes: 180, tssTarget: 150 })

    await handler({ body: { focusKey: 'RECOVERY' } } as any)
    expect(update).toHaveBeenLastCalledWith('week-1', {
      focusKey: 'RECOVERY',
      focusLabel: 'Recovery',
      isRecovery: true,
      volumeTargetMinutes: 180,
      tssTarget: 150
    })

    recoveryTargets.mockResolvedValue({})
    const typed = { focusKey: 'RECOVERY', focusLabel: 'Easy days', isRecovery: false }
    await handler({ body: typed } as any)
    expect(update).toHaveBeenLastCalledWith('week-1', typed)
  })

  it.each([
    [{ tssTarget: 999999 }, 'The weekly training load must be between 0 and 10,000.'],
    [{ volumeTargetMinutes: 10081 }, 'A week has only 168 hours.']
  ])('refuses %j with a reason', async (body, message) => {
    vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
    const { default: handler } = await import('../../../../../../server/api/plans/weeks/[id].patch')
    await expect(handler({ body } as any)).rejects.toMatchObject({ statusCode: 400, message })
    expect(update).not.toHaveBeenCalled()
  })
})
