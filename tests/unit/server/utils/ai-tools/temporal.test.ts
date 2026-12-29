import { afterEach, describe, expect, it, vi } from 'vitest'

import { temporalTools } from '../../../../../server/utils/ai-tools/temporal'

const resolve = (reference: string, base_date: string) =>
  (temporalTools('user-1', 'UTC').resolve_temporal_reference as any).execute({
    reference,
    base_date
  })

describe('resolve_temporal_reference', () => {
  afterEach(() => vi.useRealTimers())

  it.each([
    [{ reference: 'tomorrow' }, '2026-12-29'],
    [{ offset_days: 2 }, '2026-12-30'],
    [{ reference: 'tomorrow', base_date: '2027-01-04' }, '2027-01-05']
  ])('counts %j from the local day the message was sent on', async (args, resolved_date) => {
    vi.useFakeTimers({ now: new Date('2026-12-29T07:00:00Z') })
    // 23:50 on the 28th in Budapest
    const tools: any = temporalTools('user-1', 'Europe/Budapest', new Date('2026-12-28T22:50:00Z'))
    expect(await tools.resolve_temporal_reference.execute(args)).toMatchObject({ resolved_date })
  })

  it('names the day to come when "this Monday" is over', async () => {
    // A Sunday
    expect(await resolve('this Monday', '2026-12-27')).toMatchObject({
      resolved_date: '2026-12-21',
      next_date: '2026-12-28'
    })
  })

  it.each([
    ['this Sunday', '2026-12-23'],
    ['this Wednesday', '2026-12-23'],
    ['last Monday', '2026-12-23']
  ])('names no other day for "%s"', async (reference, today) => {
    expect(await resolve(reference, today)).not.toHaveProperty('next_date')
  })
})

describe('weeks and weekends', () => {
  it.each([
    ['this week', '2027-01-04', '2027-01-10'],
    ['the rest of this week', '2027-01-10', '2027-01-10'],
    ['next week', '2027-01-11', '2027-01-17'],
    ['last week', '2026-12-28', '2027-01-03'],
    ['the week after next', '2027-01-18', '2027-01-24'],
    ['the next two weeks', '2027-01-11', '2027-01-24'],
    ['in 3 weeks', '2027-01-25', '2027-01-31'],
    ['this weekend', '2027-01-09', '2027-01-10'],
    ['next weekend', '2027-01-16', '2027-01-17'],
    ['the coming weekend', '2027-01-16', '2027-01-17'],
    ['last weekend', '2027-01-02', '2027-01-03']
  ])('resolves %s from the local Sunday of the message', async (reference, start, end) => {
    // Monday in UTC, still Sunday evening in Los Angeles
    const sent = new Date('2027-01-11T05:00:00Z')
    const tools = temporalTools('user-1', 'America/Los_Angeles', sent) as any
    expect(await tools.resolve_temporal_reference.execute({ reference })).toMatchObject({
      success: true,
      base_date: '2027-01-10',
      start_date: start,
      end_date: end
    })
  })

  it('keeps refusing what it does not know', async () => {
    expect(await resolve('next month', '2027-01-10')).toMatchObject({ success: false })
    expect(await resolve('next week', 'soon')).toMatchObject({
      error_code: 'INVALID_CALENDAR_DATE'
    })
  })
})
