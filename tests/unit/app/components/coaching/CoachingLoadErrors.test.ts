// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises, type VueWrapper } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AthletesPage from '../../../../../app/pages/coaching/athletes/index.vue'
import MyTeamPage from '../../../../../app/pages/coaching/team/index.vue'
import TeamPage from '../../../../../app/pages/coaching/teams/[id].vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => {
    const t: any = (key: string) => key
    t.value = t
    return { t }
  },
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

mockNuxtImport('useRoute', () => () => ({ params: { id: 'team-1' }, query: {} }))
mockNuxtImport('useUserStore', () => () => ({ user: { id: 'coach-1' } }))
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))
mockNuxtImport('useFormat', () => () => ({ formatRelative: () => '', formatDate: () => '' }))

const slots = (names: string[]) =>
  defineComponent({ template: names.map((name) => `<slot name="${name}" />`).join('') })

const stubs = {
  CoachingInviteLink: defineComponent({ props: ['code'], template: '<span>{{ code }}</span>' }),
  UDashboardPanel: slots(['header', 'body']),
  UTabs: slots(['roster', 'groups', 'staff', 'settings']),
  UCard: slots(['header', 'default']),
  UAlert: defineComponent({
    props: ['title'],
    template: '<div role="alert">{{ title }}<slot name="actions" /></div>'
  }),
  UiEmptyState: defineComponent({ props: ['title'], template: '<div>{{ title }}<slot /></div>' }),
  UButton: defineComponent({
    props: ['label', 'loading'],
    template: '<button :disabled="loading">{{ label }}<slot /></button>'
  })
}

// Endpoints listed here fail; `pending` ones never answer.
const failing = new Set<string>()
const pending = new Set<string>()

async function mountPage(page: any) {
  const wrapper = await mountSuspended(page, { shallow: true, global: { stubs } })
  await flushPromises()
  return wrapper
}

const retryButton = (wrapper: VueWrapper<any>, key: string) =>
  wrapper.findAll('button').find((button) => button.text() === key)!

beforeEach(() => {
  failing.clear()
  pending.clear()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal(
    '$fetch',
    vi.fn(async (url: string, options?: { method?: string }) => {
      if (options?.method === 'POST') return {}
      if (pending.has(url)) return new Promise(() => {})
      if (failing.has(url)) throw new Error('offline')
      if (url === '/api/coaching/teams/team-1')
        return {
          id: 'team-1',
          name: 'T',
          members: [{ userId: 'coach-1', role: 'OWNER', user: {} }]
        }
      return []
    })
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it.each([
  ['athlete list', AthletesPage, '/api/coaching/athletes/invites'],
  ['team', TeamPage, '/api/coaching/teams/team-1/invites'],
  ['personal code', MyTeamPage, '/api/coaching/invite']
] as const)('removes expired links from the open %s page', async (_, page, url) => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2026-12-31T23:59:30Z'))
  try {
    const invite = {
      id: 'one',
      role: 'ATHLETE',
      code: 'OLDLINK',
      expiresAt: '2027-01-01T00:00:00Z'
    }
    const next = { ...invite, id: 'two', code: 'NEWLINK', expiresAt: '2027-01-02T00:00:00Z' }
    const fetch = globalThis.$fetch
    vi.stubGlobal('$fetch', async (path: string) => {
      if (path === url) return page === MyTeamPage ? invite : [invite, next]
      return fetch(path)
    })
    const wrapper =
      page === MyTeamPage
        ? await mountSuspended(MyTeamPage, {
            global: { stubs: { ...stubs, UModal: true, UDashboardNavbar: true } }
          })
        : await mountPage(page)
    await flushPromises()
    expect(wrapper.text()).toContain('OLDLINK')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(wrapper.text()).not.toContain('OLDLINK')
    expect(wrapper.text()).toContain(page === MyTeamPage ? 'team_generate_code' : 'NEWLINK')
    wrapper.unmount()
  } finally {
    vi.useRealTimers()
  }
})

describe.each([
  {
    loader: 'athlete list',
    page: AthletesPage,
    url: '/api/coaching/athletes',
    error: 'athletes_list_error_title',
    retry: 'athletes_list_error_retry',
    empty: 'athletes_empty_title',
    unavailable: undefined
  },
  {
    loader: 'pending requests',
    page: AthletesPage,
    url: '/api/coaching/athletes/requests',
    error: 'athletes_requests_error_title',
    retry: 'athletes_requests_error_retry',
    empty: undefined,
    unavailable: undefined
  },
  {
    loader: 'pending invites',
    page: AthletesPage,
    url: '/api/coaching/athletes/invites',
    error: 'athletes_invites_error_title',
    retry: 'athletes_invites_error_retry',
    empty: undefined,
    unavailable: undefined
  },
  {
    loader: 'team roster',
    page: TeamPage,
    url: '/api/coaching/teams/team-1/roster',
    error: 'team_detail_roster_error_title',
    retry: 'team_detail_retry',
    empty: 'team_detail_roster_empty',
    unavailable: 'team_detail_roster_unavailable'
  },
  {
    loader: 'team invites',
    page: TeamPage,
    url: '/api/coaching/teams/team-1/invites',
    error: 'team_detail_invites_error_title',
    retry: 'team_detail_retry',
    empty: 'team_detail_invites_empty',
    unavailable: 'team_detail_invites_unavailable'
  }
])('$loader', ({ page, url, error, retry, empty, unavailable }) => {
  it('shows a failed load as an error, not as empty, and recovers on retry', async () => {
    failing.add(url)
    const wrapper = await mountPage(page)

    expect(wrapper.text()).toContain(error)
    if (empty) expect(wrapper.text()).not.toContain(empty)
    if (unavailable) expect(wrapper.text()).toContain(unavailable)

    failing.clear()
    await retryButton(wrapper, retry).trigger('click')
    await flushPromises()

    expect(wrapper.text()).not.toContain(error)
    if (empty) expect(wrapper.text()).toContain(empty)
    if (unavailable) expect(wrapper.text()).not.toContain(unavailable)
  })
})

describe('retry while the page reloads', () => {
  it('is disabled until the reload that another action started has finished', async () => {
    failing.add('/api/coaching/athletes/invites')
    const wrapper = await mountPage(AthletesPage)
    const retry = () => retryButton(wrapper, 'athletes_invites_error_retry')
    expect(retry().attributes('disabled')).toBeUndefined()

    // Creating a share link reloads every section.
    pending.add('/api/coaching/athletes')
    void (wrapper.vm as any).$.setupState.createShareInvite()
    await flushPromises()

    expect(retry().attributes('disabled')).toBeDefined()
  })

  it('is disabled on the team page too', async () => {
    failing.add('/api/coaching/teams/team-1/invites')
    const wrapper = await mountPage(TeamPage)
    const retry = () => retryButton(wrapper, 'team_detail_retry')
    expect(retry().attributes('disabled')).toBeUndefined()

    pending.add('/api/coaching/teams/team-1/roster')
    void (wrapper.vm as any).$.setupState.refreshTeam()
    await flushPromises()

    expect(retry().attributes('disabled')).toBeDefined()
  })
})

it.each([
  ['OWNER', ['ATHLETE', 'COACH', 'ADMIN']],
  ['ADMIN', ['ATHLETE', 'COACH']],
  ['COACH', []]
] as const)('offers only roles a team %s can assign', async (role, allowed) => {
  const wrapper = await mountPage(TeamPage)
  const state = (wrapper.vm as any).$.setupState
  state.team.members[0].role = role
  expect(state.staffRoleOptions.map((item: any) => item.value)).toEqual(allowed)
  expect(state.roleLabel('OWNER')).toBe('team_role_owner')
})

it('only shows an admin the role menu for active non-owners', async () => {
  const wrapper = await mountPage(TeamPage)
  const state = (wrapper.vm as any).$.setupState
  state.team.members[0].role = 'ADMIN'
  state.team.members.push(
    { id: 'one', userId: 'one', user: { name: 'Owner' }, status: 'ACTIVE', role: 'OWNER' },
    { id: 'two', userId: 'two', user: { name: 'Active' }, status: 'ACTIVE', role: 'COACH' },
    { id: 'three', userId: 'three', user: { name: 'Inactive' }, status: 'INACTIVE', role: 'COACH' }
  )
  await flushPromises()
  expect(wrapper.find('[aria-label^="Active:"]').exists()).toBe(true)
  expect(wrapper.find('[aria-label^="Owner:"]').exists()).toBe(false)
  expect(wrapper.find('[aria-label^="Inactive:"]').exists()).toBe(false)
})

it.each([
  ['team_detail_add_coached_athlete', 'team_quickadd_tab_connected'],
  ['team_detail_add_athlete', 'team_quickadd_tab_share']
])('opens the matching team tab for %s', async (action, tab) => {
  const wrapper = await mountSuspended(TeamPage, {
    global: {
      stubs: {
        ...stubs,
        UTabs: false,
        UDashboardNavbar: true,
        UModal: {
          props: ['open'],
          template: '<div v-if="open" role="dialog"><slot name="body" /></div>'
        },
        UFormField: true,
        USelect: true,
        UIcon: true
      }
    }
  })
  await flushPromises()
  await retryButton(wrapper, action).trigger('click')
  await flushPromises()
  expect(wrapper.get('[role="dialog"] [role="tab"][aria-selected="true"]').text()).toBe(tab)
  wrapper.unmount()
})
