// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import PlanDashboard from '../../../../app/components/plans/PlanDashboard.vue'

const { toastAdd, completed, failed } = vi.hoisted(() => ({
  toastAdd: vi.fn(),
  completed: new Map<string, (run: any) => Promise<void>>(),
  failed: new Map<string, (run: any) => Promise<void>>()
}))

vi.mock('@tolgee/vue', async () => {
  const messages: Record<string, string> = (await import('../../../../app/i18n/en/plans.json'))
    .default
  const t = (key: string) => messages[key] ?? key
  return {
    useTranslate: () => ({ t: Object.assign(t, { value: t }) }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})

mockNuxtImport('useToast', () => () => ({ add: toastAdd }))
mockNuxtImport('useUserRuns', () => () => ({ refresh: vi.fn() }))
mockNuxtImport('useUserRunsState', () => () => ({
  onTaskCompleted: (id: string, callback: any) => completed.set(id, callback),
  onTaskFailed: (id: string, callback: any) => failed.set(id, callback)
}))

describe('PlanDashboard generation results', () => {
  beforeEach(async () => {
    toastAdd.mockClear()
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue([]))
    await mountSuspended(PlanDashboard, {
      shallow: true,
      props: { plan: { id: 'plan-1', blocks: [] } }
    })
  })

  it('reports a failed recalculation as failed, with its reason', async () => {
    await failed.get('adapt-training-plan')!({ error: { message: 'Workouts were kept.' } })
    expect(toastAdd).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: 'Adaptation Failed', description: 'Workouts were kept.' })
    )
  })

  it('does not report an updated plan when weekly generation saved nothing', async () => {
    await completed.get('generate-weekly-plan')!({
      output: { success: false, reason: 'QUOTA_EXCEEDED' }
    })
    expect(toastAdd).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: 'Plan Not Updated', color: 'error' })
    )
  })

  it.each(['generate-training-block', 'generate-weekly-plan'])(
    'says neutrally that a skipped %s run generated nothing',
    async (task) => {
      await completed.get(task)!({ output: { success: true, skipped: true } })
      expect(toastAdd).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ title: 'No Workouts Generated', color: 'neutral' })
      )
    }
  )

  it('reports a generated block', async () => {
    await completed.get('generate-training-block')!({ output: { success: true } })
    expect(toastAdd).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: 'Block Generated' })
    )
  })

  it('reports an updated plan when weekly generation succeeded', async () => {
    await completed.get('generate-weekly-plan')!({ output: { success: true } })
    expect(toastAdd).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: 'Plan Updated' })
    )
  })
})
