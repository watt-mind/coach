import { describe, expect, it } from 'vitest'

import { temporalTools } from '../../../../../server/utils/ai-tools/temporal'

const resolve = (reference: string, base_date: string) =>
  (temporalTools('user-1', 'UTC').resolve_temporal_reference as any).execute({
    reference,
    base_date
  })

describe('resolve_temporal_reference', () => {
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
