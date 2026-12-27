import { expect, it, vi } from 'vitest'
import { supportTools } from '../../../../../server/utils/ai-tools/support'
const { rows } = vi.hoisted(() => ({
  rows: Array.from({ length: 6 }, (_, i) => ({
    id: String(i),
    title: 'Missing ride ' + i,
    status: 'OPEN',
    comments: []
  }))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    bugReport: {
      create: async ({ data }: any) => ({ ...data, id: 'new' }),
      findMany: async ({ take }: any) => rows.slice(0, take)
    }
  }
}))
vi.mock('../../../../../server/utils/repositories/issuesRepository', () => ({
  issuesRepository: {
    getById: async () => rows[0],
    list: async () => ({ items: rows.slice(0, 5), total: 6, totalPages: 2 }),
    update: async (id: string, patch: object) => ({ ...rows[0], ...patch, id }),
    addComment: async (bugReportId: string, userId: string, content: string) => ({
      id: 'comment',
      bugReportId,
      user: { id: userId },
      content
    })
  }
}))
const tools = supportTools('runner', 'room')
it('signals more bug reports when a sixth one falls outside the first five', async () => {
  expect(await tools.find_bug_reports.execute!({ limit: 5 }, {} as any)).toMatchObject({
    count: 5,
    has_more: true
  })
  expect(await tools.ticket_search.execute!({ limit: 5, page: 1 }, {} as any)).toMatchObject({
    total: 6,
    count: 5,
    totalPages: 2
  })
})
it('returns stored support identifiers and values through both creation names and edits', async () => {
  for (const tool of [tools.ticket_create, tools.report_bug]) {
    expect(
      await tool.execute!(
        { title: 'Ride missing', description: 'Monday evening club ride was not imported.' },
        {} as any
      )
    ).toMatchObject({ id: 'new', success: true })
  }
  const ticket_id = '0'
  expect(
    await tools.ticket_get.execute!({ ticket_id, include_comments: false }, {} as any)
  ).toMatchObject({ ticket: { id: ticket_id, comments: [] } })
  expect(
    await tools.ticket_update.execute!({ ticket_id, title: 'Missing swim' }, {} as any)
  ).toMatchObject({ ticket: { id: ticket_id, title: 'Missing swim', status: 'OPEN' } })
  expect(
    await tools.ticket_comment.execute!(
      { ticket_id, content: 'The pool swim is missing too.' },
      {} as any
    )
  ).toMatchObject({ comment: { ticketId: ticket_id, id: 'comment' } })
})
