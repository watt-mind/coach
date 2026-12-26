import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => undefined)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('getRouterParam', () => 'id-1')
vi.stubGlobal('readBody', async (event: any) => event.body)

const repository = vi.hoisted(() => ({
  checkTeamAccess: vi.fn(),
  getGroupDetails: vi.fn(),
  updateTeam: vi.fn(async (id: string, data: any) => ({ id, ...data })),
  updateGroup: vi.fn(async (id: string, data: any) => ({ id, ...data }))
}))
vi.mock('../../../../../server/utils/repositories/teamRepository', () => ({
  teamRepository: repository
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'coach-1' }))
}))

const event = (body: any) => ({ body, context: {} }) as any

describe('renaming a team or group', () => {
  beforeEach(() => vi.clearAllMocks())

  it('lets owners and admins rename a team', async () => {
    const { default: patch } = await import('../../../../../server/api/coaching/teams/[id].patch')
    repository.checkTeamAccess.mockResolvedValue(true)
    await expect(patch(event({ name: ' North ', description: '' }))).resolves.toEqual({
      id: 'id-1',
      name: 'North',
      description: ''
    })
    expect(repository.checkTeamAccess).toHaveBeenCalledWith('id-1', 'coach-1', ['OWNER', 'ADMIN'])

    await expect(patch(event({ name: ' N ' }))).rejects.toMatchObject({ statusCode: 400 })
    repository.checkTeamAccess.mockResolvedValue(false)
    await expect(patch(event({ name: 'South' }))).rejects.toMatchObject({ statusCode: 404 })
    expect(repository.updateTeam).toHaveBeenCalledTimes(1)
  })

  it('renames a group for its coach or the staff of its team only', async () => {
    const { default: patch } = await import('../../../../../server/api/coaching/groups/[id].patch')
    repository.getGroupDetails.mockResolvedValue({ teamId: null, coachId: 'coach-1' })
    await expect(patch(event({ name: 'Juniors' }))).resolves.toMatchObject({ name: 'Juniors' })

    repository.getGroupDetails.mockResolvedValue({ teamId: null, coachId: 'coach-2' })
    await expect(patch(event({ name: 'Juniors' }))).rejects.toMatchObject({ statusCode: 403 })

    repository.getGroupDetails.mockResolvedValue({ teamId: 'team-1', coachId: 'coach-1' })
    repository.checkTeamAccess.mockResolvedValue(false)
    await expect(patch(event({ name: 'Juniors' }))).rejects.toMatchObject({ statusCode: 403 })
    expect(repository.updateGroup).toHaveBeenCalledTimes(1)
  })
})
