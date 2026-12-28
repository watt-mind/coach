// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { it, expect, vi } from 'vitest'
import Operations from '../../../../app/pages/admin/stats/llm/operations.vue'
const rows = vi.hoisted(() =>
  Array.from({ length: 20 }, (_, i) => ({ date: '2026-04-10', operation: 'op' + i, cost: i }))
)
mockNuxtImport('useFetch', () => () => ({ data: ref({ dailyCosts: rows, operations: [] }) }))
it('builds daily costs without scanning all records per cell', async () => {
  const find = vi.spyOn(rows, 'find')
  const wrapper = await mountSuspended(Operations, { shallow: true })
  expect((wrapper.vm as any).dailyCostsChartData.datasets[19].data).toEqual([19])
  expect(find).not.toHaveBeenCalled()
})
