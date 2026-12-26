import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('requires kilogram numbers even when the example uses pounds', () => {
  const prompt = readFileSync('trigger/suggest-goals.ts', 'utf8')
    .split('const prompt = `')[1]!
    .split('Identify any potential goal conflicts')[0]
  expect(prompt).toMatch(/weight_kg.*currentValue.*targetValue.*kilograms/)
})
