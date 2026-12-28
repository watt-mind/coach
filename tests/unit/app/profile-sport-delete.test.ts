// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import SportSettings from '../../../app/components/profile/SportSettings.vue'
import SettingsPage from '../../../app/pages/profile/settings.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: Object.assign((key: string) => key, { value: (key: string) => key }) })
}))

mockNuxtImport('useAuth', () => () => ({
  status: { value: 'authenticated' },
  getSession: vi.fn(async () => null),
  refresh: vi.fn(async () => null),
  data: { value: { user: { timezone: 'UTC' } } }
}))
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))

const fallback = { id: 'default', name: 'Default', isDefault: true, types: [] }
const run = { id: 'run', name: 'Run', types: ['Run'] }

mockNuxtImport('useFetch', () => async (url: string) => ({
  data: ref(
    url === '/api/profile'
      ? { profile: { sportSettings: [fallback, run] } }
      : url === '/api/availability'
        ? []
        : {}
  ),
  refresh: vi.fn()
}))

const patched: any[] = []
const answer = async (body: any) => ({ profile: { sportSettings: body?.sportSettings } })
let patch = answer
let stored: any[] | null = null
const lookups: any[] = []
vi.stubGlobal('$fetch', async (_url: string, options: any = {}) => {
  if (options.method !== 'PATCH') {
    lookups.push(options)
    if (stored) return { profile: { sportSettings: stored } }
    return Promise.reject(new TypeError('Failed to fetch'))
  }
  patched.push(options.body)
  return patch(options.body)
})

async function mountSports() {
  const page = await mountSuspended(SettingsPage, {
    global: {
      stubs: {
        UDashboardPanel: { template: '<div><slot name="body" /></div>' },
        ProfileSportSettings: true,
        ProfileBasicSettings: true,
        ProfileMissingProfileFieldsGuide: true,
        SettingsAvailabilitySettings: true,
        UModal: true
      }
    }
  })
  // Opening the tab also starts a navigation. Let it finish, or it can outlive
  // the test's browser window and fail the whole run.
  const navigated = new Promise<void>((resolve) => useRouter().afterEach(() => resolve()))
  ;(page.vm as any).setActiveTab('sports')
  await Promise.race([navigated, new Promise((resolve) => setTimeout(resolve, 500))])
  await flushPromises()
  return page.findComponent(SportSettings)
}

describe('sport profile deletion payload', () => {
  it('names the removed profile once, and only when one was removed', async () => {
    const child = await mountSports()

    child.vm.$emit('update:settings', [fallback], 'run')
    await flushPromises()
    child.vm.$emit('update:settings', [fallback])
    await flushPromises()

    // Unchanged profiles are not sent: they may be out of date here (CW-1346).
    expect(patched).toEqual([
      { sportSettings: [], deletedSportSettingIds: ['run'] },
      { sportSettings: [], deletedSportSettingIds: [] }
    ])

    patched.length = 0
    const added = { name: 'Swim', types: ['Swim'], externalId: 'manual_1', source: 'manual' }
    child.vm.$emit('update:settings', [{ ...fallback, name: 'All' }, added])
    await flushPromises()

    expect(patched[0].sportSettings).toEqual([{ id: 'default', name: 'All' }, added])
  }, 120_000)

  it('does not repeat a failed deletion with a later save (CW-1525)', async () => {
    const child = await mountSports()
    patched.length = 0
    patch = async () => Promise.reject(new TypeError('Failed to fetch'))
    child.vm.$emit('update:settings', [fallback], 'run')
    await flushPromises()

    expect(child.props('settings').map((p: any) => p.id)).toEqual(['default', 'run'])

    patch = answer
    child.vm.$emit('update:settings', [{ ...fallback, ftp: 250 }, run])
    await flushPromises()
    expect(patched[1].deletedSportSettingIds).toEqual([])
  }, 120_000)

  it('sends a value set back after a save whose answer was lost (CW-1527)', async () => {
    const child = await mountSports()
    patched.length = 0
    patch = async () => Promise.reject(new TypeError('Failed to fetch'))
    child.vm.$emit('update:settings', [{ ...fallback, ftp: 270 }, run])
    await flushPromises()

    // The server answers with whole profiles
    patch = async (body) => ({
      profile: { sportSettings: body.sportSettings.map((sent: any) => ({ ...fallback, ...sent })) }
    })
    // `fallback` is the stored list as loaded, without the FTP
    child.vm.$emit('update:settings', [{ ...fallback, ftp: null }, run])
    await flushPromises()
    expect(patched[1].sportSettings).toEqual([{ id: 'default', ftp: null }])

    // Once answered it counts as stored again
    child.vm.$emit('update:settings', [{ ...fallback, ftp: null }, run])
    await flushPromises()
    expect(patched[2].sportSettings).toEqual([])
    patch = answer
  }, 120_000)

  it('saves one at a time, so an older answer cannot win (CW-1525)', async () => {
    const child = await mountSports()
    patched.length = 0
    const answers: (() => void)[] = []
    // The server answers with whole profiles
    patch = (body) =>
      new Promise((resolve) => {
        const saved = body.sportSettings.map((sent: any) => ({ ...fallback, ...sent }))
        answers.push(() => resolve({ profile: { sportSettings: saved } }))
      })
    child.vm.$emit('update:settings', [{ ...fallback, ftp: 230 }, run])
    child.vm.$emit('update:settings', [{ ...fallback, ftp: 250 }, run])
    await flushPromises()
    expect(patched).toHaveLength(1)

    answers[0]!()
    await flushPromises()
    expect(child.props('settings')[0].ftp).toBe(250)
    answers[1]!()
    await flushPromises()
    expect(child.props('settings')[0].ftp).toBe(250)
    expect(patched[1].sportSettings).toEqual([{ id: 'default', ftp: 250 }])
    patch = answer
  }, 120_000)

  it('deletes a new profile removed before its save told the ID (CW-1525)', async () => {
    const child = await mountSports()
    patched.length = 0
    const swim = { name: 'Swim', types: ['Swim'], externalId: 'manual_2', source: 'manual' }
    let respond = () => {}
    patch = () =>
      new Promise((resolve) => {
        respond = () => resolve({ profile: { sportSettings: [{ ...swim, id: 'swim' }] } })
      })
    child.vm.$emit('update:settings', [fallback, run, swim])
    await flushPromises()
    child.vm.$emit('update:settings', [fallback, run], undefined)
    patch = answer
    respond()
    await flushPromises()

    expect(patched[1]).toEqual({ sportSettings: [], deletedSportSettingIds: ['swim'] })
    expect(child.props('settings').map((p: any) => p.id)).toEqual(['default', 'run'])
  }, 120_000)

  it('keeps zones the server made for a save when a waiting one follows (CW-1525)', async () => {
    const child = await mountSports()
    patched.length = 0
    let respond = () => {}
    patch = () =>
      new Promise((resolve) => {
        const saved = { ...run, lthr: 170, hrZones: [{ name: 'Z1', min: 0, max: 140 }] }
        respond = () => resolve({ profile: { sportSettings: [saved] } })
      })
    const edited = { ...run, lthr: 170, hrZones: [{ name: 'Z1', min: 0, max: 130 }] }
    child.vm.$emit('update:settings', [fallback, edited])
    await flushPromises()
    child.vm.$emit('update:settings', [fallback, { ...edited, name: 'Trail' }])
    patch = answer
    respond()
    await flushPromises()

    expect(patched[1].sportSettings).toEqual([{ id: 'run', name: 'Trail' }])
  }, 120_000)

  it('deletes a removed profile whose creation answer was lost', async () => {
    const child = await mountSports()
    patched.length = 0
    const swim = { name: 'Swim', types: ['Swim'], externalId: 'manual_3', source: 'manual' }
    patch = async () => Promise.reject(new TypeError('Failed to fetch'))
    child.vm.$emit('update:settings', [fallback, run, swim])
    await flushPromises()

    // The server had stored it
    stored = [fallback, run, { ...swim, id: 'swim' }]
    patch = answer
    child.vm.$emit('update:settings', [fallback, run])
    await flushPromises()

    expect(patched[1].deletedSportSettingIds).toEqual(['swim'])
    // Without a limit, an answer that never comes would hold up every later save.
    expect(lookups.some(({ timeout }) => timeout > 0)).toBe(true)
    stored = null
  }, 120_000)
})
