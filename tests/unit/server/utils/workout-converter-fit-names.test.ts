import { describe, expect, it } from 'vitest'
import FitParser from 'fit-file-parser'
import { WorkoutConverter } from '../../../../server/utils/workout-converter'

const parse = (data: Uint8Array) =>
  new Promise<any>((resolve, reject) =>
    new FitParser({ force: true }).parse(Buffer.from(data) as any, (error: any, fit: any) =>
      error ? reject(error) : resolve(fit)
    )
  )

describe('FIT workout names', () => {
  it('are UTF-8 of at most 15 bytes, cut between characters', async () => {
    const data = WorkoutConverter.toFIT({
      title: `${'a'.repeat(14)}🚴 ride`,
      description: '',
      type: 'Ride',
      ftp: 250,
      steps: [{ name: 'Überführung 🚴', type: 'Active', durationSeconds: 60, power: { value: 1 } }]
    } as any)

    const bytes = Buffer.from(data)
    expect(bytes.includes(Buffer.from('Überführung '))).toBe(true)
    expect(bytes.includes(Buffer.from('🚴'))).toBe(false)
    const fit = await parse(data)
    expect(JSON.stringify(fit)).not.toContain('\uFFFD')
  })
})
