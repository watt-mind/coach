// @vitest-environment nuxt
import { athleteWeek } from '../../fixtures/athlete-week'
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { computed } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import WorkoutQuickViewModal from '../../../../app/components/WorkoutQuickViewModal.vue'
import PlannedWorkoutModal from '../../../../app/components/PlannedWorkoutModal.vue'

mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => {
    const translate = (key: string) => key
    return { t: computed(() => translate) }
  },
  useTolgee: () => computed(() => ({ getLanguage: () => 'en' }))
}))

/** Holds back every answer until the test releases them. */
function slowFetch() {
  let release!: () => void
  const released = new Promise<void>((done) => (release = done))
  const fetchMock = vi.fn(async (_url: string, _options?: { method?: string }) => {
    await released
    return {}
  })
  vi.stubGlobal('$fetch', fetchMock)
  return { fetchMock, release }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('confirmations of the workout quick view (CW-1343)', () => {
  const open = async () => {
    const wrapper = await mountSuspended(WorkoutQuickViewModal, {
      shallow: true,
      props: { modelValue: true, workout: { id: 'a' } }
    })
    return { wrapper, modal: wrapper.vm as any }
  }

  it('closes when another workout takes the place of the one it was opened for', async () => {
    const { fetchMock, release } = slowFetch()
    release()
    const { wrapper, modal } = await open()
    modal.confirmDelete()
    modal.unlinkWorkout()

    await wrapper.setProps({ workout: { id: 'b' } })

    expect(modal.showDeleteConfirm).toBe(false)
    expect(modal.showUnlinkConfirm).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('closes and reloads when the activity is linked to another plan by now (CW-1430)', async () => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockRejectedValue(Object.assign(new Error('Linked'), { statusCode: 409 }))
    )
    const { wrapper, modal } = await open()
    modal.unlinkWorkout()
    await modal.executeUnlink()

    expect(wrapper.emitted('updated')).toEqual([['a']])
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
  })

  it('leaves the next workout open when a slow delete finishes', async () => {
    const { fetchMock, release } = slowFetch()
    const { wrapper, modal } = await open()
    modal.confirmDelete()
    const deleting = modal.deleteWorkout()
    await wrapper.setProps({ workout: { id: 'b' } })

    release()
    await deleting

    expect(fetchMock).toHaveBeenCalledWith('/api/workouts/a', { method: 'DELETE' })
    expect(wrapper.emitted('deleted')).toEqual([['a']])
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })

  it('keeps the confirmation of the next workout when a slow change finishes', async () => {
    const { release } = slowFetch()
    const { wrapper, modal } = await open()
    modal.confirmDelete()
    const deleting = modal.deleteWorkout()
    modal.unlinkWorkout()
    const unlinking = modal.executeUnlink()
    await wrapper.setProps({ workout: { id: 'b' } })
    modal.confirmDelete()
    modal.unlinkWorkout()

    release()
    await Promise.all([deleting, unlinking])

    expect(modal.showDeleteConfirm).toBe(true)
    expect(modal.showUnlinkConfirm).toBe(true)
  })
})

describe('confirmations of the planned workout modal (CW-1343)', () => {
  const open = async () => {
    const wrapper = await mountSuspended(PlannedWorkoutModal, {
      shallow: true,
      props: { modelValue: true, plannedWorkout: { id: 'a' } } as any
    })
    return { wrapper, modal: wrapper.vm as any }
  }

  it('closes when the modal shows another workout', async () => {
    const { release } = slowFetch()
    release()
    const { wrapper, modal } = await open()
    modal.confirmDelete()
    modal.confirmMarkCompleteWithoutActivity()

    await wrapper.setProps({ plannedWorkout: { id: 'b' } } as any)

    expect(modal.showDeleteConfirm).toBe(false)
    expect(modal.showMarkCompleteConfirm).toBe(false)
  })

  it('reports and closes only the workout a slow delete was for', async () => {
    const { release } = slowFetch()
    const { wrapper, modal } = await open()
    const deleting = modal.executeDelete()
    await wrapper.setProps({ plannedWorkout: { id: 'b' } } as any)

    release()
    await deleting

    expect(wrapper.emitted('deleted')).toEqual([['a']])
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })

  it('keeps the dialogs of the next workout when slow changes finish', async () => {
    const { release } = slowFetch()
    const { wrapper, modal } = await open()
    const changes = [
      modal.executeDelete(),
      modal.executeMarkCompleteWithoutActivity(),
      modal.submitTime()
    ]
    await wrapper.setProps({ plannedWorkout: { id: 'b' } } as any)
    modal.confirmDelete()
    modal.confirmMarkCompleteWithoutActivity()
    modal.openTimeModal()

    release()
    await Promise.all(changes)

    expect(modal.showDeleteConfirm).toBe(true)
    expect(modal.showMarkCompleteConfirm).toBe(true)
    expect(modal.showTimeModal).toBe(true)
  })
})

describe('duration in the workout quick view', () => {
  it('rounds to minutes as the lists do', async () => {
    const wrapper = await mountSuspended(WorkoutQuickViewModal, {
      shallow: true,
      props: { modelValue: true, workout: { id: 'a', durationSec: 3599 } }
    })

    const stats = (wrapper.vm as any).stats
    expect(stats.find((stat: any) => stat.label === 'quick_duration').value).toBe('1h')
  })
})

it('omits empty provider stats from quick view', async () => {
  const wrapper = await mountSuspended(WorkoutQuickViewModal, {
    shallow: true,
    props: {
      modelValue: true,
      workout: {
        ...athleteWeek.ride,
        averageHr: 0,
        averageWatts: 0,
        normalizedPower: 0,
        kilojoules: 0
      }
    }
  })
  expect((wrapper.vm as any).stats.filter((s: any) => s.value === 0)).toEqual([
    { label: 'TSS', value: 0 }
  ])
})
it('keeps entered zero TSS in the quick stats', async () => {
  const wrapper = await mountSuspended(WorkoutQuickViewModal, {
    shallow: true,
    props: { modelValue: true, workout: athleteWeek.ride }
  })
  expect((wrapper.vm as any).stats).toContainEqual({ label: 'TSS', value: 0 })
})
