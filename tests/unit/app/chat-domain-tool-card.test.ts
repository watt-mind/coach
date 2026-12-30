// @vitest-environment happy-dom
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import ChatDomainToolCard from '../../../app/components/chat/ChatDomainToolCard.vue'

vi.mock('@tolgee/vue', () => import('../mocks/tolgee-en'))

const { user } = vi.hoisted(() => ({ user: { timezone: 'America/Los_Angeles' } }))
mockNuxtImport('useAuth', () => () => ({ data: { value: { user } } }) as any)
mockNuxtImport('useUserStore', () => () => ({ profile: null }) as any)

async function expandedText(toolName: string, response: any) {
  const wrapper = mount(ChatDomainToolCard, {
    props: { toolName, status: 'success', response },
    global: { stubs: { UBadge: { template: '<span><slot /></span>' }, UIcon: true } }
  })
  await wrapper.find('button').trigger('click')
  return wrapper.text().replace(/\s+/g, ' ')
}

describe('ChatDomainToolCard', () => {
  it('treats patch_nutrition_items as a nutrition tool', () => {
    const wrapper = mount(ChatDomainToolCard, {
      props: {
        toolName: 'patch_nutrition_items',
        status: 'success',
        response: {
          message: 'Successfully updated 1 item in snacks.',
          totals: {
            calories: 500,
            protein: 25,
            carbs: 60,
            fat: 10,
            water_ml: 250
          }
        }
      },
      global: {
        stubs: {
          UBadge: {
            template: '<span><slot /></span>'
          },
          UIcon: {
            props: ['name'],
            template: '<i :data-name="name" />'
          }
        }
      }
    })

    const icon = wrapper.find('i[data-name]')

    expect(icon.attributes('data-name')).toBe('i-ph-fork-knife-bold')
    expect(wrapper.text()).toContain('Patch nutrition items')
    expect(wrapper.text()).toContain('Successfully updated 1 item in snacks.')
  })

  it.each([
    ['Pounds', 'ft/in', 'Weight 154.3 lbs', '5\'11"'],
    ['Kilograms', 'cm', 'Weight 70.0 kg', '180 cm']
  ])('converts the stored weight and height to %s and %s (CW-1342)', async (...row) => {
    const [weightUnits, heightUnits, weight, height] = row
    const text = await expandedText('get_user_profile', {
      weight: 70,
      weightUnits,
      height: 180,
      heightUnits
    })

    expect(text).toContain(weight)
    expect(text).toContain(height)
  })

  it('shows six feet for a height that rounds up to them', async () => {
    const text = await expandedText('get_user_profile', { height: 182.6, heightUnits: 'ft/in' })
    expect(text).toContain('6\'0"')
  })

  it.each([
    ['an instant', '2026-01-11T04:00:00Z'],
    ['a local time without an offset', '2026-01-10T20:00:00']
  ])('shows %s of a meal in the timezone of the athlete (CW-1342)', async (_label, logged_at) => {
    const text = await expandedText('log_nutrition_meal', {
      current_meal_items: [{ id: '1', name: 'Pasta', logged_at }]
    })
    expect(text).toContain('Jan 10, 8:00 PM')
  })

  it('shows the values that were saved for a day', async () => {
    const values = { sleep_hours: 0, resting_hr: 48, stress: 8 }
    const text = await expandedText('update_daily_wellness', { date: '2026-01-10', values })
    for (const badge of ['Sleep 0 h', 'Resting HR 48', 'Stress 8']) expect(text).toContain(badge)
    expect(text).not.toContain('Mood')
  })

  it('shows wellness events and other dates in the timezone of the athlete', async () => {
    const event = { id: '1', category: 'FATIGUE', timestamp: '2026-01-11T04:00:00Z' }
    expect(await expandedText('record_wellness_event', { event })).toContain('Jan 10, 8:00 PM')
    expect(await expandedText('get_wellness_events', { events: [event] })).toContain(
      'Jan 10, 8:00 PM'
    )
    expect(await expandedText('other_tool', { timestamp: '2026-01-11T04:00:00Z' })).toContain(
      'Jan 10'
    )
    // A calendar date keeps its day.
    expect(await expandedText('other_tool', { date: '2026-01-11T00:00:00.000Z' })).toContain(
      'Jan 11'
    )
  })

  it('shows the workouts of a generated plan and its rest days (CW-1411)', async () => {
    const text = await expandedText('get_current_plan', {
      plan: {
        days: [
          {
            date: '2026-01-12',
            dayOfWeek: 1,
            workoutType: 'Ride',
            title: 'Threshold 3x10',
            durationMinutes: 90,
            targetTSS: 85
          },
          {
            date: '2026-01-13',
            dayOfWeek: 2,
            workoutType: 'Rest',
            title: 'Rest day',
            targetTSS: 0
          },
          // The shape of older plans.
          { day: 'Wednesday', date: '2026-01-14', workouts: [{ title: 'Easy run' }], tss: 40 }
        ]
      }
    })

    expect(text).toMatch(/2026-01-12 ?1 workout ?1h 30m ?TSS 85 ?Threshold 3x10/)
    expect(text).toMatch(/2026-01-13 ?Rest \/ open ?Rest day/)
    expect(text).toMatch(/Wednesday ?2026-01-14 ?1 workout ?TSS 40 ?Easy run/)
  })
})

it.each(['search_workouts', 'search_planned_workouts'])(
  'renders stored and paginated %s cards',
  async (tool) => {
    const rows = [{ id: 'one', title: 'Interval day' }]
    for (const response of [rows, { workouts: rows, total: 1, has_more: false }]) {
      const text = await expandedText(tool, response)
      expect(text).toContain('Interval day')
      expect(text).not.toContain('Found 0 results')
    }
  }
)
