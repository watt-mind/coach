import { FitWriter } from '@markw65/fit-file-writer'
import { expect, it } from 'vitest'
import { parseFitFile } from '../../../../server/utils/fit'

function ride(records: number) {
  const writer = new FitWriter()
  const start = writer.time(new Date('2026-01-02T03:04:05Z'))
  writer.writeMessage('file_id', { type: 'activity', time_created: start }, null, true)
  for (let i = 0; i < records; i++) {
    writer.writeMessage('record', { timestamp: start + i, heart_rate: 120, power: 200 })
  }
  const view = writer.finish()
  return Buffer.from(view.buffer, view.byteOffset, view.byteLength)
}

it('keeps the records of a file that was cut short', async () => {
  const whole = ride(200)
  const cut = Buffer.from(whole.subarray(0, Math.floor(whole.length / 2)))
  const before = Buffer.from(cut)

  expect((await parseFitFile(whole)).records).toHaveLength(200)
  const { records } = await parseFitFile(cut)

  expect(records.length).toBeGreaterThan(80)
  expect(records[0]).toMatchObject({ heart_rate: 120, power: 200 })
  // The caller stores the file as it was received.
  expect(cut.equals(before)).toBe(true)
})
