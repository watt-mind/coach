// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import GroupManager from '../../../../../app/components/coaching/GroupManager.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => {
    const t = (key: string) => key
    t.value = t
    return { t }
  }
}))
const fetchMock = vi.fn()
afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockReset()
})
async function mountGroups(defaultTeamId?: string, athletes: { id: string; name: string }[] = []) {
  vi.stubGlobal('$fetch', fetchMock)
  const wrapper = await mountSuspended(GroupManager, {
    shallow: true,
    props: {
      groups: [],
      athletes,
      activeGroupId: 'all',
      defaultTeamId,
      teams: ['OWNER', 'ADMIN', 'COACH', 'ATHLETE'].map((role) => ({
        role,
        team: { id: role, name: role }
      }))
    }
  })
  return (wrapper.vm as any).$.setupState
}

it('uses the team for consecutive creations and only offers staff memberships', async () => {
  const state = await mountGroups('COACH')
  expect(state.teamOptions.map((item: any) => item.value)).toEqual([
    'private',
    'OWNER',
    'ADMIN',
    'COACH'
  ])
  for (const name of ['First', 'Second']) {
    state.newGroup.name = name
    await state.createGroup()
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/coaching/groups',
      expect.objectContaining({ body: expect.objectContaining({ name, teamId: 'COACH' }) })
    )
  }
})
it('keeps new groups private on the athlete list', async () => {
  const state = await mountGroups()
  state.newGroup.name = 'Personal'
  await state.createGroup()
  expect(fetchMock.mock.calls[0]![1].body.teamId).toBeUndefined()
})
it('clears the selection and ignores out-of-order member lists', async () => {
  const state = await mountGroups()
  const first = Promise.withResolvers<any>()
  const second = Promise.withResolvers<any>()
  fetchMock.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  const a = state.openMemberManager({ id: 'a' })
  state.currentMembers = [{ athleteId: 'old' }]
  state.selectedAthleteId = 'old'
  const b = state.openMemberManager({ id: 'b' })
  expect(state.currentMembers).toEqual([])
  expect(state.selectedAthleteId).toBe('')
  first.resolve({ members: [{ athleteId: 'a' }] })
  await a
  expect(state.loadingMembers).toBe(true)
  expect(state.currentMembers).toEqual([])
  second.resolve({ members: [{ athleteId: 'b' }] })
  await b
  expect(state.currentMembers).toEqual([{ athleteId: 'b' }])
})
it('ignores a response after closing the dialog', async () => {
  const state = await mountGroups()
  fetchMock.mockResolvedValueOnce({ members: [{ athleteId: 'a' }] })
  const request = state.openMemberManager({ id: 'a' })
  state.isMemberModalOpen = false
  await request
  expect(state.currentMembers).toEqual([])
})

it('opens the form empty after a cancelled entry', async () => {
  const state = await mountGroups('COACH')
  state.isCreateModalOpen = true
  await nextTick()
  state.newGroup.name = 'Typed'
  state.isCreateModalOpen = false
  await nextTick()
  state.isCreateModalOpen = true
  await nextTick()
  expect(state.newGroup).toEqual({ name: '', description: '', teamId: 'COACH' })
})

it('shows a confirmed membership even when the member list cannot be reloaded', async () => {
  const athlete = { id: 'a', name: 'Sam' }
  const state = await mountGroups(undefined, [athlete])
  fetchMock.mockResolvedValueOnce({ members: [] })
  await state.openMemberManager({ id: 'g' })
  state.selectedAthleteId = athlete.id
  fetchMock
    .mockResolvedValueOnce({ athleteId: athlete.id, groupId: 'g' })
    .mockRejectedValue(new Error('offline'))

  await state.addMember()

  expect(state.currentMembers).toEqual([
    expect.objectContaining({ athleteId: athlete.id, athlete })
  ])
  expect(state.availableAthleteOptions).toEqual([])
  expect(state.selectedAthleteId).toBe('')
})

it('keeps namesakes distinguishable when one is already a group member', async () => {
  const athletes = ['a', 'b'].map((id) => ({ id, name: 'Alex', email: id + '@example.test' }))
  const state = await mountGroups(undefined, athletes)
  state.currentMembers = [{ athleteId: 'a', athlete: athletes[0] }]
  expect(state.availableAthleteOptions[0].label).toBe('Alex (b@example.test)')
})
