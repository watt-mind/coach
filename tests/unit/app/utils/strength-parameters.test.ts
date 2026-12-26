import { expect, it } from 'vitest'
import {
  changeStrengthLoad,
  canOfferStrengthParameter,
  type StrengthLoadMode
} from '../../../../app/utils/strengthWorkout'
it('converts whole and per-side weights to half units, clearing incompatible loads', () => {
  const target = {
    loadMode: 'weight_lb' as StrengthLoadMode,
    setRows: [{ index: 1, id: '1', loadValue: '125' }]
  }
  changeStrengthLoad(target, 'weight_kg')
  expect(target.setRows[0]!.loadValue).toBe('56.5')
  changeStrengthLoad(target, 'weight_per_side_kg')
  expect(target.setRows[0]!.loadValue).toBe('')
  target.setRows[0]!.loadValue = '10,5'
  changeStrengthLoad(target, 'weight_per_side_lb')
  expect(target.setRows[0]!.loadValue).toBe('23')
})
it('offers only rest once a load is selected', () => {
  const options = ['load:generic', 'load:weight_kg', 'rest']
  expect(options.filter((v) => canOfferStrengthParameter(['load:generic'], v))).toEqual(['rest'])
  expect(options.filter((v) => canOfferStrengthParameter(['load:generic', 'rest'], v))).toEqual([])
})

it.each([
  ['weight_kg', '60 kg', 'weight_lb', '132.5 lb'],
  ['weight_kg', '60-70', 'weight_lb', '132.5-154.5'],
  ['generic', '60', 'weight_lb', '60'],
  ['generic', '60 kg', 'weight_lb', '132.5 lb'],
  ['weight_lb', 'Band', 'weight_kg', 'Band'],
  ['generic', '80%', 'weight_kg', ''],
  ['generic', 'RPE 8', 'weight_lb', ''],
  ['weight_kg', '60', 'none', '']
] as const)(
  'switches %s %s to %s without losing usable text',
  (loadMode, loadValue, mode, expected) => {
    const target = { loadMode, setRows: [{ index: 1, id: '1', loadValue }] }
    changeStrengthLoad(target, mode)
    expect(target.setRows[0]!.loadValue).toBe(expected)
  }
)
