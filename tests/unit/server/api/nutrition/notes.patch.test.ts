import { beforeEach, expect, it, vi } from 'vitest'
import handler from '../../../../../server/api/nutrition/[id]/notes.patch'

const { repository } = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  vi.stubGlobal('getRouterParam', () => 'n1')
  vi.stubGlobal('readBody', async (event: any) => event.body)
  return { repository: { getById: vi.fn(), update: vi.fn(), markAnalysisOutdated: vi.fn() } }
})
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'u1' })
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: repository
}))

const analyzed = {
  id: 'n1',
  notes: 'Stomach upset',
  notesUpdatedAt: new Date('2026-03-01T09:00:00Z'),
  aiAnalyzedAt: new Date('2026-03-01T10:00:00Z')
}

beforeEach(() => {
  vi.clearAllMocks()
  repository.getById.mockResolvedValue(analyzed)
  repository.update.mockImplementation(async (_id, data) => ({ ...analyzed, ...data }))
})

it.each([
  ['a corrected note', 'Skipped lunch', 1],
  ['a removed note', null, 1],
  ['other spacing', 'Stomach  upset\n', 0]
])('takes back the analysis that read the note: %s', async (_name, notes, calls) => {
  await (handler as any)({ body: { notes } })
  expect(repository.markAnalysisOutdated).toHaveBeenCalledTimes(calls)
  if (calls) expect(repository.markAnalysisOutdated).toHaveBeenCalledWith('n1', ['COMPLETED'])
})

it.each([
  ['Stomach upset', false],
  ['Skipped lunch', true]
])('dates the note anew only when its text changes: %s', async (notes, isDated) => {
  await (handler as any)({ body: { notes } })
  expect('notesUpdatedAt' in repository.update.mock.calls[0]![1]).toBe(isDated)
})
